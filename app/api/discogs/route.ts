import { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "../../../lib/rateLimit";

const DISCOGS_API_BASE = "https://api.discogs.com";
const DISCOGS_USER_AGENT = "VinylLensApp/1.0 +https://vinyllens.app";

type DiscogsAction =
  | "collection"
  | "collection_value"
  | "price_suggestions"
  | "marketplace_stats"
  | "release_details"
  | "barcode_search";

function hasControlChars(str: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function isValidUsername(username: unknown): username is string {
  if (typeof username !== "string") return false;
  const trimmed = username.trim();
  return (
    trimmed.length >= 1 &&
    trimmed.length <= 100 &&
    !hasControlChars(trimmed) &&
    !/[/\\?#%\s]/.test(trimmed) &&
    !trimmed.includes("..")
  );
}

function parsePositiveInt(value: unknown, max = 1_000_000_000): number | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const num = Number(trimmed);
    return Number.isSafeInteger(num) && num > 0 && num <= max ? num : null;
  }
  if (typeof value === "number") {
    return Number.isInteger(value) && value > 0 && value <= max ? value : null;
  }
  return null;
}

function parseCleanBarcode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 4 || trimmed.length > 32) return null;
  if (hasControlChars(trimmed) || trimmed.includes("..")) return null;
  if (!/^[0-9A-Za-z\- ]+$/.test(trimmed)) return null;
  return trimmed;
}

export async function POST(request: NextRequest) {
  const rate = checkRateLimit(request, "discogs", 240, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many Discogs requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const action = body?.action as DiscogsAction;
  const rawToken = typeof body?.token === "string" ? body.token.trim().slice(0, 200) : "";
  const token = rawToken.replace(/[^\x21-\x7E]/g, "");

  let targetUrl: string;

  switch (action) {
    case "collection": {
      if (!isValidUsername(body?.username)) {
        return NextResponse.json({ error: "Valid Discogs username is required." }, { status: 400 });
      }
      const page = parsePositiveInt(body?.page ?? 1, 1000) ?? 1;
      const cleanUser = encodeURIComponent(body.username.trim());
      targetUrl = `${DISCOGS_API_BASE}/users/${cleanUser}/collection/folders/0/releases?per_page=100&sort=added&sort_order=desc&page=${page}`;
      break;
    }

    case "collection_value": {
      if (!isValidUsername(body?.username) || !token) {
        return NextResponse.json(
          { error: "Username and Discogs token are required." },
          { status: 400 }
        );
      }
      const cleanUser = encodeURIComponent(body.username.trim());
      targetUrl = `${DISCOGS_API_BASE}/users/${cleanUser}/collection/value`;
      break;
    }

    case "price_suggestions": {
      const releaseId = parsePositiveInt(body?.releaseId);
      if (!releaseId || !token) {
        return NextResponse.json(
          { error: "Valid releaseId and Discogs token are required." },
          { status: 400 }
        );
      }
      targetUrl = `${DISCOGS_API_BASE}/marketplace/price_suggestions/${releaseId}`;
      break;
    }

    case "marketplace_stats": {
      const releaseId = parsePositiveInt(body?.releaseId);
      if (!releaseId || !token) {
        return NextResponse.json(
          { error: "Valid releaseId and Discogs token are required." },
          { status: 400 }
        );
      }
      targetUrl = `${DISCOGS_API_BASE}/marketplace/stats/${releaseId}`;
      break;
    }

    case "release_details": {
      const releaseId = parsePositiveInt(body?.releaseId);
      if (!releaseId) {
        return NextResponse.json({ error: "Valid releaseId is required." }, { status: 400 });
      }
      targetUrl = `${DISCOGS_API_BASE}/releases/${releaseId}`;
      break;
    }

    case "barcode_search": {
      const cleanBarcode = parseCleanBarcode(body?.barcode);
      if (!cleanBarcode) {
        return NextResponse.json(
          { error: "Please enter or scan a valid vinyl barcode (4–32 characters)." },
          { status: 400 }
        );
      }
      if (!token) {
        return NextResponse.json(
          { error: "A Discogs Personal Access Token is required to search barcodes on Discogs." },
          { status: 401 }
        );
      }
      targetUrl = `${DISCOGS_API_BASE}/database/search?barcode=${encodeURIComponent(cleanBarcode)}&type=release&per_page=15`;
      break;
    }

    default:
      return NextResponse.json({ error: "Unsupported Discogs action." }, { status: 400 });
  }

  try {
    const headers: Record<string, string> = {
      "User-Agent": DISCOGS_USER_AGENT,
      Accept: "application/vnd.discogs.v2.json+json",
    };
    if (token) {
      headers.Authorization = `Discogs token=${token}`;
    }

    const upstream = await fetch(targetUrl, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(12000),
      cache: "no-store",
    });

    const retryAfter = upstream.headers.get("Retry-After");
    const rateRemaining = upstream.headers.get("X-Discogs-Ratelimit-Remaining");
    const rateUsed = upstream.headers.get("X-Discogs-Ratelimit-Used");
    const text = await upstream.text();

    let payload: unknown;
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = { message: text || "Unexpected response from Discogs." };
    }

    const resHeaders: Record<string, string> = {
      "Cache-Control": "no-store",
    };
    if (retryAfter) {
      resHeaders["Retry-After"] = retryAfter;
    }
    if (rateRemaining !== null) {
      resHeaders["X-Discogs-Ratelimit-Remaining"] = rateRemaining;
    }
    if (rateUsed !== null) {
      resHeaders["X-Discogs-Ratelimit-Used"] = rateUsed;
    }

    return NextResponse.json(payload, {
      status: upstream.status,
      headers: resHeaders,
    });
  } catch (error) {
    console.error("Discogs proxy error:", error);
    return NextResponse.json(
      { error: "Unable to reach Discogs API right now." },
      { status: 502 }
    );
  }
}
