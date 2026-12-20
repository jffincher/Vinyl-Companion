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
import { MixTrack, RecordItem, Track } from "../../../../types";

export const maxDuration = 26;

interface VerifiedReleaseInput {
  record: RecordItem;
  tracks: Track[];
}

const trackMixSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    playlistName: {
      type: Type.STRING,
      description: "A creative title for this verified vinyl track mix",
    },
    description: {
      type: Type.STRING,
      description: "A concise 1-2 sentence description of the listening arc and mood",
    },
    selections: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          recordId: { type: Type.INTEGER },
          trackIndex: { type: Type.INTEGER },
          flowNote: {
            type: Type.STRING,
            description: "Very short optional listening flow note (max 8 words), never inventing track metadata",
          },
        },
        required: ["recordId", "trackIndex"],
      },
      description: "Ordered list of verified tracks referenced STRICTLY by recordId and 0-based trackIndex.",
    },
  },
  required: ["playlistName", "description", "selections"],
};

function parseDurationSec(duration: string): number {
  if (!duration || typeof duration !== "string") return 0;
  const parts = duration.trim().split(":").map((p) => Number(p.trim()));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) return Math.round(parts[0] * 60 + parts[1]);
  if (parts.length === 3) return Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  return 0;
}

export async function POST(request: NextRequest) {
  const rate = checkRateLimit(request, "gemini-track-mix", 20, 60_000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many Track Mix requests. Please wait a moment." },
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

    const rawCandidates = Array.isArray(body?.candidates) ? body.candidates.slice(0, 30) : [];
    const verifiedCandidates: VerifiedReleaseInput[] = rawCandidates
      .filter((entry: any) => entry && typeof entry === "object" && typeof entry?.record?.id === "number")
      .map((entry: any) => {
        const tracks: Track[] = Array.isArray(entry.tracks)
          ? entry.tracks
              .filter(
                (t: any) =>
                  t && typeof t === "object" && typeof t.title === "string" && t.title.trim().length > 0
              )
              .slice(0, 24)
              .map((t: any) => ({
                position: typeof t.position === "string" ? t.position.trim() : "",
                title: t.title.trim(),
                duration: typeof t.duration === "string" ? t.duration.trim() : "",
              }))
          : [];
        return { record: entry.record as RecordItem, tracks };
      })
      .filter((entry: VerifiedReleaseInput) => entry.tracks.length > 0);

    const totalAvailableTracks = verifiedCandidates.reduce((sum, c) => sum + c.tracks.length, 0);
    if (verifiedCandidates.length === 0 || totalAvailableTracks === 0) {
      return NextResponse.json(
        { error: "No verified Discogs tracklists were available to mix." },
        { status: 400 }
      );
    }

    const genre =
      typeof body?.genre === "string" && body.genre.trim()
        ? body.genre.trim().slice(0, 120)
        : "Mixed";
    const mood =
      typeof body?.mood === "string" && body.mood.trim()
        ? body.mood.trim().slice(0, 400)
        : "Balanced listening flow";
    const subMode = body?.subMode === "DJ_SET" ? "DJ_SET" : "PLAYLIST";
    const requestedTrackCount = Number(body?.trackCount);
    const trackCount = Number.isFinite(requestedTrackCount)
      ? Math.max(1, Math.min(20, Math.min(totalAvailableTracks, Math.round(requestedTrackCount))))
      : Math.min(8, totalAvailableTracks);
    const requestedMinutes = Number(body?.setMinutes);
    const setMinutes = Number.isFinite(requestedMinutes)
      ? Math.max(15, Math.min(180, Math.round(requestedMinutes)))
      : 45;
    const requestedSimilarity = Number(body?.similarity);
    const similarity = Number.isFinite(requestedSimilarity)
      ? Math.max(0, Math.min(100, Math.round(requestedSimilarity)))
      : 70;

    // Build lookup map for strict server-side verification — AI never writes track metadata
    const candidateById = new Map<number, VerifiedReleaseInput>();
    for (const c of verifiedCandidates) {
      candidateById.set(c.record.id, c);
    }

    const compactCatalog = verifiedCandidates.map(({ record, tracks }) => {
      const genres = Array.isArray(record.genre)
        ? record.genre.slice(0, 3).map((g) => String(g).slice(0, 24)).join("/")
        : "";
      const styles = Array.isArray(record.styles)
        ? record.styles.slice(0, 3).map((s) => String(s).slice(0, 24)).join("/")
        : "";
      const trackListText = tracks
        .map((t, idx) => {
          const pos = t.position ? `${t.position} ` : "";
          const dur = t.duration ? `(${t.duration})` : "";
          return `[${idx}] ${pos}${t.title.slice(0, 60)}${dur}`;
        })
        .join(" | ");
      return `recordId=${record.id} | ${String(record.artist || "").slice(0, 60)} - ${String(record.title || "").slice(0, 70)} (${record.year || "?"}) [${genres}${styles ? `; ${styles}` : ""}]\n  ${trackListText}`;
    });

    const modeInstructions =
      subMode === "DJ_SET"
        ? `Mode: DJ Set aiming near ~${setMinutes} minutes (${similarity}% similarity/cohesion). Sequence tracks into a smooth intro -> build -> peak -> cool-down arc.`
        : `Mode: Quick Mix of exactly ${trackCount} tracks arranged into a logical, satisfying listening sequence matching the mood.`;

    const prompt = `Select and sequence individual tracks ONLY from the verified Discogs catalog below.
Genre focus: ${genre} | Mood/Atmosphere: ${mood}
${modeInstructions}

STRICT RULES:
- Return ONLY valid (recordId, trackIndex) pairs that literally exist in the catalog below.
- Do NOT invent titles, durations, positions, or IDs.
- Prefer variety across different records/artists (never pick the exact same track twice).
- flowNote should be a very brief sequencing cue (e.g. "Warm opener", "Energy lift", "Late cool-down") — never include invented durations or BPM numbers.

Verified Catalog:
${compactCatalog.join("\n")}`;

    const ai = getServerAI();
    const response = await generateContentWithRetry(
      ai,
      {
        model: GEMINI_FAST_MODEL,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: trackMixSchema,
          maxOutputTokens: 1200,
        },
      },
      1
    );

    const text = response.text;
    if (!text) {
      return NextResponse.json({ error: "Empty response from Gemini API." }, { status: 502 });
    }

    let parsed: any;
    try {
      parsed = JSON.parse(extractJsonText(text));
    } catch {
      return NextResponse.json({ error: "Invalid Track Mix format returned by AI." }, { status: 502 });
    }

    const usedKeys = new Set<string>();
    const verifiedTracks: MixTrack[] = [];

    if (Array.isArray(parsed?.selections)) {
      for (const sel of parsed.selections) {
        const recordId = Number(sel?.recordId);
        const trackIndex = Number(sel?.trackIndex);
        if (!Number.isInteger(recordId) || !Number.isInteger(trackIndex)) continue;

        const key = `${recordId}:${trackIndex}`;
        if (usedKeys.has(key)) continue;

        const candidate = candidateById.get(recordId);
        if (!candidate) continue;

        const exactTrack = candidate.tracks[trackIndex];
        if (!exactTrack || !exactTrack.title) continue;

        usedKeys.add(key);
        const flowNote =
          typeof sel?.flowNote === "string" && sel.flowNote.trim()
            ? sel.flowNote.trim().slice(0, 80)
            : undefined;

        verifiedTracks.push({
          record: candidate.record,
          trackTitle: exactTrack.title, // Verbatim from Discogs
          trackPosition: exactTrack.position || undefined, // Verbatim from Discogs (never invented)
          trackDuration: exactTrack.duration || undefined, // Verbatim from Discogs (never invented)
          trackVerified: true,
          flowNote,
        });
      }
    }

    if (verifiedTracks.length === 0) {
      return NextResponse.json(
        { error: "Could not match verified tracks from your collection. Please try regenerating." },
        { status: 422 }
      );
    }

    // Calculate total duration strictly from verified Discogs durations
    let verifiedTotalSeconds = 0;
    let timedTrackCount = 0;
    for (const t of verifiedTracks) {
      const sec = parseDurationSec(t.trackDuration || "");
      if (sec > 0) {
        verifiedTotalSeconds += sec;
        timedTrackCount += 1;
      }
    }

    return NextResponse.json({
      name:
        typeof parsed?.playlistName === "string" && parsed.playlistName.trim()
          ? parsed.playlistName.trim().slice(0, 120)
          : `${genre} Track Mix`,
      description:
        typeof parsed?.description === "string" && parsed.description.trim()
          ? parsed.description.trim().slice(0, 400)
          : "Curated exclusively from verified tracks in your Discogs collection.",
      tracks: verifiedTracks,
      verifiedTotalSeconds,
      timedTrackCount,
    });
  } catch (error) {
    console.error("Server Track Mix Error:", error);
    const { status, message } = formatGeminiError(error);
    return NextResponse.json({ error: message }, { status });
  }
}
