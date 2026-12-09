import { NextRequest, NextResponse } from "next/server";
import { Type, Schema } from "@google/genai";
import {
  getServerAI,
  GEMINI_MODEL,
  generateContentWithRetry,
  extractJsonText,
  formatGeminiError,
} from "../../../../lib/geminiServer";
import { checkRateLimit } from "../../../../lib/rateLimit";
import { RecordItem, MixTrack } from "../../../../types";
import { VinylFormatFilter, isRecordFormatMatch } from "../../../../services/formatUtils";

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

    relevantRecords = [...relevantRecords].sort(() => 0.5 - Math.random()).slice(0, 200);

    const simplifiedCollection = relevantRecords.map((r) => ({
      id: r.id,
      artist: String(r.artist || "").slice(0, 120),
      title: String(r.title || "").slice(0, 150),
      genre: Array.isArray(r.genre) ? r.genre.slice(0, 5).map((g) => String(g).slice(0, 40)).join(", ") : "",
      year: typeof r.year === "number" ? r.year : 0,
      format: String(r.format || "").slice(0, 80),
      styles: Array.isArray(r.styles) ? r.styles.slice(0, 5).map((s) => String(s).slice(0, 40)).join(", ") : "",
      durationSeconds: typeof r.totalDurationSeconds === "number" ? r.totalDurationSeconds : undefined,
      tracklist: Array.isArray(r.tracklist)
        ? r.tracklist.slice(0, 20).map((t) => ({
            title: String(t.title || "").slice(0, 100),
            pos: String(t.position || "").slice(0, 12),
            dur: String(t.duration || "").slice(0, 12),
          }))
        : undefined,
    }));

    const formatConstraint =
      formatFilter === "7_INCH"
        ? 'FORMAT REQUIREMENT: 7" Vinyl Only DJ Set (45 RPM singles). Every track must be drawn strictly from 7" records. Note the 45-DJ styling in the description.'
        : formatFilter === "12_INCH"
        ? 'FORMAT REQUIREMENT: 12" Vinyl Only DJ Set (12" singles, maxi-singles, and EPs). Every track must be drawn strictly from 12" records. Note the 12" extended mix flow in the description.'
        : 'FORMAT REQUIREMENT: Mix of all vinyl formats (including full LP album tracks, 12" singles, and 7" records). Mix album tracks and singles seamlessly.';

    const prompt = `
      Act as a professional DJ preparing a set for a live performance.
      Create a DJ set that lasts approximately ${totalMinutes} minutes using tracks FROM THE DATA PROVIDED BELOW.

      Target Genre: ${genre}
      Similarity Level: ${similarity}% (Higher means tracks should be very similar in style/energy, lower means more eclectic)
      Format Selection: ${formatFilter === "7_INCH" ? '7" Singles Only' : formatFilter === "12_INCH" ? '12" Only' : "All Formats (incl. LP)"}

      ${formatConstraint}

      CRITICAL RULES:
      1. Only use record IDs that exist in the provided list.
      2. DO NOT SELECT THE ENTIRE ALBUM. Instead, pick ONE SPECIFIC TRACK from each record you select.
      3. Use the "durationSeconds" field (if available) or the individual track "dur" field to calculate the total set time.
      4. If duration is missing, estimate it (Single track: ~5m).
      5. The sum of durations for all selected tracks should be as close as possible to ${totalMinutes * 60} seconds.
      6. Order the tracks for a professional DJ flow (intro, build-up, peak, cool-down).
      7. The similarity level ${similarity}% should guide how closely the tracks match in mood and sub-genre.

      Return a JSON object with:
      - setName: A cool name for the DJ set
      - description: A professional DJ's notes on the set's progression, mentioning the format selection and total duration.
      - selectedTracks: Array of objects with { recordId, trackTitle, trackPosition, trackDuration }
      - estimatedTotalTime: The total time in minutes (sum of track durations / 60)

      Library Data:
      ${JSON.stringify(simplifiedCollection)}
    `;

    const ai = getServerAI();
    const response = await generateContentWithRetry(ai, {
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: djSetSchema,
      },
    });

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
