import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import {
  getServerAI,
  GEMINI_MODEL,
  generateContentWithRetry,
  extractJsonText,
  formatGeminiError,
} from "../../../../lib/geminiServer";
import { checkRateLimit } from "../../../../lib/rateLimit";

export async function POST(request: NextRequest) {
  const rate = checkRateLimit(request, "gemini-news", 20, 60_000);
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
    const rawArtists = Array.isArray(body?.artists) ? body.artists : [];

    const artists: string[] = rawArtists
      .filter((a: unknown): a is string => typeof a === "string" && a.trim().length > 0)
      .map((a: string) => a.trim().slice(0, 100))
      .slice(0, 50);

    if (artists.length === 0) {
      return NextResponse.json({ news: [] });
    }

    const prompt = `
      I have a vinyl record collection featuring these artists: ${artists.join(", ")}.

      Provide 3-5 short, interesting "news" items or "did you know" facts about these artists or their recent activities.
      Focus on things a music collector would find fascinating (anniversaries, rare pressings, current tours, or historical trivia).

      Format each item as a short paragraph. Keep it engaging and concise.
      Return the items as a JSON array of strings.
    `;

    const ai = getServerAI();
    const response = await generateContentWithRetry(ai, {
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
    });

    const text = response.text;
    if (!text) {
      return NextResponse.json({ error: "Empty response from Gemini API." }, { status: 502 });
    }

    let news: unknown;
    try {
      news = JSON.parse(extractJsonText(text));
    } catch {
      return NextResponse.json({ error: "Invalid response format from Gemini API." }, { status: 502 });
    }
    return NextResponse.json({ news: Array.isArray(news) ? news : [] });
  } catch (error) {
    console.error("Server Artist News Error:", error);
    const { status, message } = formatGeminiError(error);
    return NextResponse.json({ error: message }, { status });
  }
}
