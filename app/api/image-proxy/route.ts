import { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "../../../lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

function detectRasterImageMime(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  // GIF: GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return "image/gif";
  }
  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  // AVIF: ....ftypavif / ....ftypavis
  if (
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70 &&
    bytes[8] === 0x61 &&
    bytes[9] === 0x76 &&
    bytes[10] === 0x69
  ) {
    return "image/avif";
  }
  return null;
}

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

async function fetchWithHeaderProfile(
  url: string,
  useBrowserHeaders: boolean
): Promise<Response> {
  const headers: Record<string, string> = useBrowserHeaders
    ? {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "image/avif,image/webp,image/apng,image/png,image/jpeg,image/gif,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      }
    : {
        "User-Agent": "VinylCompanionApp/1.0 (+https://vinyllens.app)",
        Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5",
      };

  return fetch(url, {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(12000),
    headers,
  });
}

async function fetchSafeImage(initialUrl: URL): Promise<Response> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop < 4; hop++) {
    // Use browser-compatible headers for Discogs CDN (behind Cloudflare); fall back if rejected
    const preferBrowserHeaders = currentUrl.hostname.toLowerCase().endsWith("discogs.com");
    let res = await fetchWithHeaderProfile(currentUrl.toString(), preferBrowserHeaders);

    if (res.status === 403 || res.status === 429 || res.status === 503) {
      res = await fetchWithHeaderProfile(currentUrl.toString(), !preferBrowserHeaders);
    }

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
  const rate = checkRateLimit(request, "image-proxy", 1500, 60_000);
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

  const normalizedUrl = rawUrl.startsWith("http://")
    ? rawUrl.replace(/^http:\/\//i, "https://")
    : rawUrl;

  const parsedUrl = isAllowedImageUrl(normalizedUrl);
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

    const buffer = await upstream.arrayBuffer();
    if (buffer.byteLength > 10 * 1024 * 1024) {
      return NextResponse.json({ error: "Image exceeds maximum allowed size" }, { status: 413 });
    }

    const bytes = new Uint8Array(buffer);
    const rawContentType = (upstream.headers.get("content-type") || "")
      .split(";")[0]
      .trim()
      .toLowerCase();

    let resolvedContentType: string | null = ALLOWED_RASTER_IMAGE_TYPES.has(rawContentType)
      ? rawContentType
      : null;

    if (!resolvedContentType && (!rawContentType || rawContentType.includes("octet-stream"))) {
      resolvedContentType = detectRasterImageMime(bytes);
    }

    if (!resolvedContentType) {
      return NextResponse.json({ error: "Unsupported image content type" }, { status: 415 });
    }

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": resolvedContentType,
        "Cache-Control": "private, max-age=86400, stale-while-revalidate=604800",
        "CDN-Cache-Control": "no-store",
        "Netlify-CDN-Cache-Control": "no-store",
        Vary: "Origin",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    console.error("Image proxy error:", error);
    return NextResponse.json({ error: "Unable to load cover image" }, { status: 502 });
  }
}
