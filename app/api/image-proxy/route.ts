import { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "../../../lib/rateLimit";

const ALLOWED_EXACT_HOSTS = new Set([
  "i.discogs.com",
  "st.discogs.com",
  "img.discogs.com",
  "s.discogs.com",
  "picsum.photos",
  "fastly.picsum.photos",
  "upload.wikimedia.org",
]);

const ALLOWED_RASTER_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host.startsWith("[::1]") ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd")
  ) {
    return true;
  }

  // Block raw IPv4 literals including loopback, link-local, and RFC1918 ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
    // Block all other raw IP literals for external cover fetches
    return true;
  }

  return false;
}

function isAllowedImageUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== "443") return null;

    const hostname = parsed.hostname.toLowerCase();
    if (isPrivateOrLocalHost(hostname)) return null;

    const isAllowed =
      ALLOWED_EXACT_HOSTS.has(hostname) ||
      hostname.endsWith(".discogs.com");

    return isAllowed ? parsed : null;
  } catch {
    return null;
  }
}

async function fetchSafeImage(initialUrl: URL): Promise<Response> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop < 4; hop++) {
    const res = await fetch(currentUrl.toString(), {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: {
        "User-Agent": "VinylLensApp/1.0",
        Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5",
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        throw new Error("Invalid redirect response");
      }
      const nextRaw = new URL(location, currentUrl).toString();
      const validatedNext = isAllowedImageUrl(nextRaw);
      if (!validatedNext) {
        throw new Error("Redirect target host not allowed");
      }
      currentUrl = validatedNext;
      continue;
    }

    return res;
  }

  throw new Error("Too many redirects");
}

export async function GET(request: NextRequest) {
  const rate = checkRateLimit(request, "image-proxy", 240, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many image requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
    );
  }

  const rawUrl = request.nextUrl.searchParams.get("url");
  if (!rawUrl) {
    return NextResponse.json({ error: "Missing url parameter" }, { status: 400 });
  }

  const parsedUrl = isAllowedImageUrl(rawUrl);
  if (!parsedUrl) {
    return NextResponse.json({ error: "Unsupported or disallowed image URL" }, { status: 400 });
  }

  try {
    const upstream = await fetchSafeImage(parsedUrl);
    if (!upstream.ok) {
      return NextResponse.json(
        { error: `Failed to fetch cover image (${upstream.status})` },
        { status: upstream.status }
      );
    }

    const rawContentType = (upstream.headers.get("content-type") || "image/jpeg")
      .split(";")[0]
      .trim()
      .toLowerCase();

    if (!ALLOWED_RASTER_IMAGE_TYPES.has(rawContentType)) {
      return NextResponse.json({ error: "Unsupported image content type" }, { status: 415 });
    }

    const buffer = await upstream.arrayBuffer();
    if (buffer.byteLength > 10 * 1024 * 1024) {
      return NextResponse.json({ error: "Image exceeds maximum allowed size" }, { status: 413 });
    }

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": rawContentType,
        "Cache-Control": "public, max-age=86400",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    console.error("Image proxy error:", error);
    return NextResponse.json({ error: "Unable to load cover image" }, { status: 502 });
  }
}
