import { NextRequest, NextResponse } from "next/server";
import {
  getServerAI,
  GEMINI_FAST_MODEL,
  generateContentWithRetry,
  generateContentStreamWithRetry,
  formatGeminiError,
} from "../../../../lib/geminiServer";
import { checkRateLimit } from "../../../../lib/rateLimit";

interface CacheEntry {
  trivia: string;
  expiresAt: number;
}

const TRIVIA_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const TRIVIA_CACHE_MAX = 500;
const triviaCache = new Map<string, CacheEntry>();

function getCachedTrivia(key: string): string | null {
  const entry = triviaCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    triviaCache.delete(key);
    return null;
  }
  return entry.trivia;
}

function setCachedTrivia(key: string, trivia: string) {
  if (triviaCache.size >= TRIVIA_CACHE_MAX) {
    const oldestKey = triviaCache.keys().next().value;
    if (oldestKey) triviaCache.delete(oldestKey);
  }
  triviaCache.set(key, {
    trivia,
    expiresAt: Date.now() + TRIVIA_CACHE_TTL_MS,
  });
}

export async function POST(request: NextRequest) {
  const rate = checkRateLimit(request, "gemini-trivia", 40, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many AI requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
    );
  }

  try {
    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    const artist = typeof body?.artist === "string" ? body.artist.trim().slice(0, 200) : "";
    const title = typeof body?.title === "string" ? body.title.trim().slice(0, 200) : "";
    const stream = body?.stream === true;

    if (!artist || !title) {
      return NextResponse.json(
        { error: "Both artist and title are required." },
        { status: 400 }
      );
    }

    const cacheKey = `${artist.toLowerCase()}::${title.toLowerCase()}`;
    const cached = getCachedTrivia(cacheKey);
    if (cached) {
      if (stream) {
        return new NextResponse(cached, {
          status: 200,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }
      return NextResponse.json({ trivia: cached });
    }

    const prompt = `Share one concise, fascinating vinyl collector trivia fact about the album "${title}" by "${artist}" (production gear, pressing detail, or backstory). Max 45 words, no intro.`;

    const ai = getServerAI();
    const requestParams = {
      model: GEMINI_FAST_MODEL,
      contents: prompt,
    };

    if (stream) {
      const responseStream = await generateContentStreamWithRetry(ai, requestParams);
      const encoder = new TextEncoder();
      let accumulated = "";

      const readable = new ReadableStream({
        async start(controller) {
          try {
            for await (const chunk of responseStream) {
              const part = chunk.text;
              if (part) {
                accumulated += part;
                controller.enqueue(encoder.encode(part));
              }
            }
            const finalTrimmed = accumulated.trim();
            if (finalTrimmed) {
              setCachedTrivia(cacheKey, finalTrimmed);
            }
            controller.close();
          } catch (err) {
            controller.error(err);
          }
        },
      });

      return new NextResponse(readable, {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    const response = await generateContentWithRetry(ai, requestParams);
    const text = response.text?.trim();
    if (!text) {
      return NextResponse.json(
        { error: "Album details currently unavailable." },
        { status: 502 }
      );
    }

    setCachedTrivia(cacheKey, text);
    return NextResponse.json({ trivia: text });
  } catch (error) {
    console.error("Server Trivia Error:", error);
    const { status, message } = formatGeminiError(error);
    return NextResponse.json({ error: message }, { status });
  }
}
