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

const playlistSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    playlistName: {
      type: Type.STRING,
      description: "A creative name for the playlist",
    },
    description: {
      type: Type.STRING,
      description: "A short description of the vibe and flow of the playlist",
    },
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
      description: "The specific tracks selected for this playlist.",
    },
  },
  required: ["playlistName", "description", "selectedTracks"],
};

const VALID_FILTERS = new Set<VinylFormatFilter>(["ALL", "7_INCH", "12_INCH"]);

export async function POST(request: NextRequest) {
  const rate = checkRateLimit(request, "gemini-playlist", 20, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many playlist requests. Please wait a moment." },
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
        { error: "Collection is empty. Cannot generate playlist." },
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
    const vibe =
      typeof body?.vibe === "string" && body.vibe.trim()
        ? body.vibe.trim().slice(0, 500)
        : "Good energy";
    const requestedTrackCount = Number(body?.trackCount);
    const trackCount = Number.isFinite(requestedTrackCount)
      ? Math.max(1, Math.min(20, Math.round(requestedTrackCount)))
      : 5;
    const formatFilter: VinylFormatFilter = VALID_FILTERS.has(body?.formatFilter)
      ? body.formatFilter
      : "ALL";

    // Filter by vinyl format first
    let formatPool = collection.filter((r) => isRecordFormatMatch(r.format || "", formatFilter));
    if (formatPool.length === 0) {
      formatPool = collection;
    }

    // Filter by genre client-equivalent server-side to keep prompt focused
    let relevantRecords = formatPool.filter(
      (r) =>
        (Array.isArray(r.genre) &&
          r.genre.some((g) => g.toLowerCase().includes(genre.toLowerCase()))) ||
        (Array.isArray(r.styles) &&
          r.styles.some((s) => s.toLowerCase().includes(genre.toLowerCase())))
    );

    if (relevantRecords.length < trackCount) {
      relevantRecords = formatPool;
    }

    relevantRecords = [...relevantRecords].sort(() => 0.5 - Math.random()).slice(0, 200);

    const simplifiedCollection = relevantRecords.map((r) => ({
      id: r.id,
      artist: String(r.artist || "").slice(0, 120),
      title: String(r.title || "").slice(0, 150),
      genre: Array.isArray(r.genre) ? r.genre.slice(0, 5).map((g) => String(g).slice(0, 40)).join(", ") : "",
      year: typeof r.year === "number" ? r.year : 0,
      styles: Array.isArray(r.styles) ? r.styles.slice(0, 5).map((s) => String(s).slice(0, 40)).join(", ") : "",
      format: String(r.format || "").slice(0, 80),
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
        ? 'FORMAT REQUIREMENT: 7" Singles Only (45 RPM). You MUST only pick tracks from 7" records. Channel the punchy energy of 7-inch vinyl singles in the playlist name and notes.'
        : formatFilter === "12_INCH"
        ? 'FORMAT REQUIREMENT: 12" Vinyl Only (12" singles, maxi-singles, EPs). You MUST only pick tracks from 12" records. Channel extended 12-inch club cuts and deep grooves in the playlist name and notes.'
        : 'FORMAT REQUIREMENT: Mix of all vinyl formats (including full LP albums, 12" singles, and 7" records). Seamlessly integrate LP album tracks with singles.';

    const prompt = `
      Act as a world-class music curator and DJ with deep knowledge of vinyl culture.
      Create a seamless mix of exactly ${trackCount} tracks FROM THE DATA PROVIDED BELOW.

      Target Genre: ${genre}
      Desired Vibe: ${vibe}
      Format Selection: ${formatFilter === "7_INCH" ? '7" Singles Only' : formatFilter === "12_INCH" ? '12" Only' : "All Formats (incl. LP)"}

      ${formatConstraint}

      CRITICAL RULES:
      1. Only use record IDs that exist in the provided list.
      2. DO NOT SELECT THE ENTIRE ALBUM. Instead, pick ONE SPECIFIC TRACK from each record you select.
      3. Order the tracks so they flow perfectly together (consider genre, era, and energy).
      4. The playlist name should be creative, evocative, and related to the vibe.
      5. The description should explain WHY these tracks were chosen, how they transition, and acknowledge the vinyl format mix.

      Library Data (Subset):
      ${JSON.stringify(simplifiedCollection)}
    `;

    const ai = getServerAI();
    const response = await generateContentWithRetry(ai, {
      model: GEMINI_MODEL,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: playlistSchema,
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
      return NextResponse.json({ error: "Invalid playlist format returned by AI." }, { status: 502 });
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
        { error: "AI could not find matching tracks in your library." },
        { status: 422 }
      );
    }

    return NextResponse.json({
      name: result.playlistName,
      description: result.description,
      tracks: mixTracks,
    });
  } catch (error) {
    console.error("Server Playlist Error:", error);
    const { status, message } = formatGeminiError(error);
    return NextResponse.json({ error: message }, { status });
  }
}
