import { NextRequest, NextResponse } from "next/server";
import { Type, Schema } from "@google/genai";
import {
  getServerAI,
  GEMINI_FAST_MODEL,
  generateContentWithRetry,
  extractJsonText,
  formatGeminiError,
} from "../../../../lib/geminiServer";
import { checkRateLimit } from "../../../../lib/rateLimit";
import { RecordItem, MixTrack } from "../../../../types";
import { VinylFormatFilter, isRecordFormatMatch } from "../../../../services/formatUtils";

export const maxDuration = 26;

const djSetSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    setName: { type: Type.STRING },
    description: { type: Type.STRING },
    selectedTracks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          recordId: { type: Type.INTEGER },
          trackTitle: { type: Type.STRING },
          trackPosition: { type: Type.STRING },
          trackDuration: { type: Type.STRING },
        },
        required: ["recordId", "trackTitle"],
      },
    },
    estimatedTotalTime: { type: Type.NUMBER },
  },
  required: ["setName", "description", "selectedTracks", "estimatedTotalTime"],
};

const VALID_FILTERS = new Set<VinylFormatFilter>(["ALL", "7_INCH", "12_INCH"]);

export async function POST(request: NextRequest) {
  const rate = checkRateLimit(request, "gemini-dj-set", 20, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many DJ set requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } }
    );
  }

  try {
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    const rawCollection = Array.isArray(body?.collection) ? body.collection.slice(0, 500) : [];
    if (rawCollection.length === 0) {
      return NextResponse.json(
        { error: "Collection is empty. Cannot generate DJ set." },
        { status: 400 }
      );
    }

    const collection: RecordItem[] = rawCollection.filter(
      (item: unknown): item is RecordItem =>
        Boolean(item && typeof item === "object" && typeof (item as RecordItem).id === "number")
    );

    if (collection.length === 0) {
      return NextResponse.json(
        { error: "No valid records found in collection." },
        { status: 400 }
      );
    }

    const genre =
      typeof body?.genre === "string" && body.genre.trim()
        ? body.genre.trim().slice(0, 120)
        : "Mixed";
    const requestedMinutes = Number(body?.totalMinutes);
    const totalMinutes = Number.isFinite(requestedMinutes)
      ? Math.max(5, Math.min(300, Math.round(requestedMinutes)))
      : 60;
    const requestedSimilarity = Number(body?.similarity);
    const similarity = Number.isFinite(requestedSimilarity)
      ? Math.max(0, Math.min(100, Math.round(requestedSimilarity)))
      : 70;
    const formatFilter: VinylFormatFilter = VALID_FILTERS.has(body?.formatFilter)
      ? body.formatFilter
      : "ALL";

    let formatPool = collection.filter((r) => isRecordFormatMatch(r.format || "", formatFilter));
    if (formatPool.length === 0) {
      formatPool = collection.filter((r) => !(r.format || "").toUpperCase().includes("CD"));
    }
    if (formatPool.length === 0) {
      formatPool = collection;
    }

    let relevantRecords = formatPool.filter(
      (r) =>
        (Array.isArray(r.genre) &&
          r.genre.some((g) => g.toLowerCase().includes(genre.toLowerCase()))) ||
        (Array.isArray(r.styles) &&
          r.styles.some((s) => s.toLowerCase().includes(genre.toLowerCase())))
    );

    if (relevantRecords.length < 5) {
      relevantRecords = formatPool;
    }

    relevantRecords = [...relevantRecords].sort(() => 0.5 - Math.random()).slice(0, 35);

    const compactLines = relevantRecords.map((r) => {
      const genres = Array.isArray(r.genre)
        ? r.genre.slice(0, 3).map((g) => String(g).slice(0, 24)).join("/")
        : "";
      const styles = Array.isArray(r.styles)
        ? r.styles.slice(0, 3).map((s) => String(s).slice(0, 24)).join("/")
        : "";
      const dur = typeof r.totalDurationSeconds === "number" ? ` ~${Math.round(r.totalDurationSeconds / 60)}m` : "";
      const tracks =
        Array.isArray(r.tracklist) && r.tracklist.length > 0
          ? " | tracks: " +
            r.tracklist
              .slice(0, 8)
              .map(
                (t) =>
                  `${String(t.position || "").slice(0, 6)}:${String(t.title || "").slice(0, 50)}${
                    t.duration ? `(${String(t.duration).slice(0, 8)})` : ""
                  }`
              )
              .join(", ")
          : "";
      return `${r.id} | ${String(r.artist || "").slice(0, 70)} - ${String(r.title || "").slice(0, 80)} (${typeof r.year === "number" ? r.year : 0}) [${genres}${styles ? `; ${styles}` : ""}] {${String(r.format || "").slice(0, 40)}}${dur}${tracks}`;
    });

    const formatConstraint =
      formatFilter === "7_INCH"
        ? '7" Vinyl Only (45 RPM singles).'
        : formatFilter === "12_INCH"
        ? '12" Vinyl Only (maxi-singles/EPs).'
        : "Mix all vinyl formats (LP album tracks, 12\", and 7\" singles).";

    const prompt = `Build a ~${totalMinutes}-minute DJ set using ONLY the records below.
Genre: ${genre} | Similarity: ${similarity}% | Format: ${formatConstraint}
Rules: Use only valid record IDs from the list; pick ONE specific track per record; estimate missing track lengths (~5m); total near ${totalMinutes * 60}s; order intro -> build -> peak -> cool-down; write a concise 1-2 sentence description.

Records:
${compactLines.join("\n")}`;

    const ai = getServerAI();
    const response = await generateContentWithRetry(
      ai,
      {
        model: GEMINI_FAST_MODEL,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: djSetSchema,
          maxOutputTokens: 1200,
        },
      },
      1
    );

    const text = response.text;
    if (!text) {
      return NextResponse.json({ error: "Empty response from Gemini API." }, { status: 502 });
    }

    let result: any;
    try {
      result = JSON.parse(extractJsonText(text));
    } catch {
      return NextResponse.json({ error: "Invalid DJ set format returned by AI." }, { status: 502 });
    }
    const recordById = new Map(collection.map((r) => [r.id, r]));

    const mixTracks: MixTrack[] = Array.isArray(result?.selectedTracks)
      ? result.selectedTracks
          .map((t: { recordId: number; trackTitle: string; trackPosition?: string; trackDuration?: string }) => {
            const record = recordById.get(t.recordId);
            if (!record) return null;
            return {
              record,
              trackTitle: t.trackTitle,
              trackPosition: t.trackPosition,
              trackDuration: t.trackDuration,
            };
          })
          .filter((t: MixTrack | null): t is MixTrack => t !== null)
      : [];

    if (mixTracks.length === 0) {
      return NextResponse.json(
        { error: "AI could not find matching tracks for this DJ set." },
        { status: 422 }
      );
    }

    return NextResponse.json({
      name: result.setName,
      description: result.description,
      tracks: mixTracks,
      estimatedTotalTime: result.estimatedTotalTime,
    });
  } catch (error) {
    console.error("Server DJ Set Error:", error);
    const { status, message } = formatGeminiError(error);
    return NextResponse.json({ error: message }, { status });
  }
}
