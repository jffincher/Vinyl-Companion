import { RecordItem, MixTrack } from "../types";
import { VinylFormatFilter } from "./formatUtils";
import { parseDurationToSeconds } from "./discogsService";

async function postGeminiEndpoint<T>(endpoint: string, payload: unknown): Promise<T> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    if (response.status === 504 || response.status === 502) {
      throw new Error("The Mixer took too long to respond. Please try again.");
    }
    throw new Error(data?.error || `Request failed with status ${response.status}`);
  }

  return data as T;
}

function slimCollectionForMixer(
  collection: RecordItem[],
  genre: string,
  maxItems = 45
) {
  const lowerGenre = (genre || "").trim().toLowerCase();
  const matching =
    lowerGenre && lowerGenre !== "mixed"
      ? collection.filter(
          (r) =>
            (Array.isArray(r.genre) &&
              r.genre.some((g) => g.toLowerCase().includes(lowerGenre))) ||
            (Array.isArray(r.styles) &&
              r.styles.some((s) => s.toLowerCase().includes(lowerGenre)))
        )
      : [];

  const sourcePool = matching.length >= 6 ? matching : collection;
  const sampled = [...sourcePool].sort(() => 0.5 - Math.random()).slice(0, maxItems);

  const byId = new Map<number, RecordItem>();
  const slim = sampled.map((r) => {
    byId.set(r.id, r);
    return {
      id: r.id,
      artist: r.artist,
      title: r.title,
      genre: Array.isArray(r.genre) ? r.genre.slice(0, 3) : [],
      styles: Array.isArray(r.styles) ? r.styles.slice(0, 3) : [],
      year: r.year,
      format: r.format,
      totalDurationSeconds: r.totalDurationSeconds,
      tracklist: Array.isArray(r.tracklist) ? r.tracklist.slice(0, 8) : undefined,
    };
  });

  return { slim, byId };
}

function rehydrateMixTracks(tracks: MixTrack[], byId: Map<number, RecordItem>): MixTrack[] {
  return (Array.isArray(tracks) ? tracks : []).map((t) => ({
    ...t,
    record: byId.get(t.record?.id) || t.record,
  }));
}

export const generatePlaylist = async (
  collection: RecordItem[],
  genre: string,
  vibe: string,
  trackCount: number = 5,
  formatFilter: VinylFormatFilter = "ALL"
): Promise<{ name: string; description: string; tracks: MixTrack[] }> => {
  if (collection.length === 0) {
    throw new Error("Collection is empty. Cannot generate playlist.");
  }

  const { slim, byId } = slimCollectionForMixer(collection, genre, 45);
  const res = await postGeminiEndpoint<{ name: string; description: string; tracks: MixTrack[] }>(
    "/api/gemini/playlist",
    {
      collection: slim,
      genre,
      vibe,
      trackCount,
      formatFilter,
    }
  );
  return { ...res, tracks: rehydrateMixTracks(res.tracks, byId) };
};

export interface VerifiedTrackMixCandidate {
  record: RecordItem;
  tracks: { position: string; title: string; duration: string }[];
}

export const generateTrackMix = async (params: {
  candidates: VerifiedTrackMixCandidate[];
  genre: string;
  mood: string;
  subMode: "PLAYLIST" | "DJ_SET";
  trackCount: number;
  setMinutes: number;
  similarity: number;
  signal?: AbortSignal;
}): Promise<{
  name: string;
  description: string;
  tracks: MixTrack[];
  verifiedTotalSeconds: number;
  timedTrackCount: number;
}> => {
  const { candidates, genre, mood, subMode, trackCount, setMinutes, similarity, signal } = params;
  if (candidates.length === 0) {
    throw new Error("No verified Discogs tracklists are available yet.");
  }

  const byId = new Map<number, VerifiedTrackMixCandidate>();
  const slimCandidates = candidates.slice(0, 28).map((c) => {
    byId.set(c.record.id, c);
    return {
      record: {
        id: c.record.id,
        releaseId: c.record.releaseId,
        artist: c.record.artist,
        title: c.record.title,
        year: c.record.year,
        genre: Array.isArray(c.record.genre) ? c.record.genre.slice(0, 3) : [],
        styles: Array.isArray(c.record.styles) ? c.record.styles.slice(0, 3) : [],
        format: c.record.format,
      },
      tracks: c.tracks.slice(0, 24).map((t) => ({
        position: typeof t.position === "string" ? t.position.trim() : "",
        title: typeof t.title === "string" ? t.title.trim() : "",
        duration: typeof t.duration === "string" ? t.duration.trim() : "",
      })),
    };
  });

  const response = await fetch("/api/gemini/track-mix", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      candidates: slimCandidates,
      genre,
      mood,
      subMode,
      trackCount,
      setMinutes,
      similarity,
    }),
    signal,
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 504 || response.status === 502) {
      throw new Error("The Track Mix took too long to respond. Please try again.");
    }
    throw new Error(data?.error || `Request failed with status ${response.status}`);
  }

  // Rehydrate full local RecordItem (artwork, full metadata) and keep ONLY verified tracks
  const tracks: MixTrack[] = (Array.isArray(data?.tracks) ? data.tracks : [])
    .map((t: MixTrack) => {
      const candidate = byId.get(t.record?.id);
      if (!candidate) return null;
      const exactMatch = candidate.tracks.find(
        (ct) => ct.title === t.trackTitle && (ct.position || "") === (t.trackPosition || "")
      );
      if (!exactMatch) return null;
      return {
        record: candidate.record,
        trackTitle: exactMatch.title,
        trackPosition: exactMatch.position || undefined,
        trackDuration: exactMatch.duration || undefined,
        trackVerified: true,
        flowNote: typeof t.flowNote === "string" ? t.flowNote : undefined,
      };
    })
    .filter((t: MixTrack | null): t is MixTrack => t !== null);

  if (tracks.length === 0) {
    throw new Error("No verified tracks matched your selection. Please try again.");
  }

  let verifiedTotalSeconds = 0;
  let timedTrackCount = 0;
  for (const track of tracks) {
    const sec = parseDurationToSeconds(track.trackDuration || "");
    if (sec > 0) {
      verifiedTotalSeconds += sec;
      timedTrackCount += 1;
    }
  }

  return {
    name: typeof data?.name === "string" ? data.name : "Vinyl Track Mix",
    description: typeof data?.description === "string" ? data.description : "",
    tracks,
    verifiedTotalSeconds,
    timedTrackCount,
  };
};

export const generateDJSet = async (
  collection: RecordItem[],
  genre: string,
  totalMinutes: number,
  similarity: number,
  formatFilter: VinylFormatFilter = "ALL"
): Promise<{
  name: string;
  description: string;
  tracks: MixTrack[];
  estimatedTotalTime: number;
}> => {
  if (collection.length === 0) {
    throw new Error("Collection is empty. Cannot generate DJ set.");
  }

  const { slim, byId } = slimCollectionForMixer(collection, genre, 45);
  const res = await postGeminiEndpoint<{
    name: string;
    description: string;
    tracks: MixTrack[];
    estimatedTotalTime: number;
  }>("/api/gemini/dj-set", {
    collection: slim,
    genre,
    totalMinutes,
    similarity,
    formatFilter,
  });
  return { ...res, tracks: rehydrateMixTracks(res.tracks, byId) };
};

const TRIVIA_STORAGE_KEY = "vinyllens_trivia_cache_v1";
const triviaMemoryCache = new Map<string, string>();

function getClientCachedTrivia(artist: string, title: string): string | null {
  const key = `${artist.trim().toLowerCase()}::${title.trim().toLowerCase()}`;
  const mem = triviaMemoryCache.get(key);
  if (mem) return mem;

  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(TRIVIA_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, string>;
    if (parsed && typeof parsed[key] === "string" && parsed[key].trim()) {
      triviaMemoryCache.set(key, parsed[key]);
      return parsed[key];
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function setClientCachedTrivia(artist: string, title: string, trivia: string) {
  const key = `${artist.trim().toLowerCase()}::${title.trim().toLowerCase()}`;
  triviaMemoryCache.set(key, trivia);

  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem(TRIVIA_STORAGE_KEY);
    const parsed: Record<string, string> = raw ? JSON.parse(raw) : {};
    const keys = Object.keys(parsed);
    if (keys.length >= 100) {
      delete parsed[keys[0]];
    }
    parsed[key] = trivia;
    localStorage.setItem(TRIVIA_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Ignore storage quota errors
  }
}

export interface TriviaRequestOptions {
  onChunk?: (partialText: string) => void;
  signal?: AbortSignal;
}

export const generateAlbumTrivia = async (
  artist: string,
  title: string,
  options?: TriviaRequestOptions
): Promise<string> => {
  const cached = getClientCachedTrivia(artist, title);
  if (cached) {
    options?.onChunk?.(cached);
    return cached;
  }

  const useStream = Boolean(options?.onChunk);
  const response = await fetch("/api/gemini/trivia", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ artist, title, stream: useStream }),
    signal: options?.signal,
  });

  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || `Request failed with status ${response.status}`);
  }

  if (useStream && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let fullText = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      if (chunk) {
        fullText += chunk;
        const cleanPartial = fullText.trimStart();
        if (cleanPartial) {
          options?.onChunk?.(cleanPartial);
        }
      }
    }

    fullText += decoder.decode();
    const finalText = fullText.trim();
    if (!finalText) {
      throw new Error("Album details currently unavailable.");
    }

    setClientCachedTrivia(artist, title, finalText);
    return finalText;
  }

  const data = await response.json().catch(() => null);
  const trivia = typeof data?.trivia === "string" ? data.trivia.trim() : "";
  if (!trivia) {
    throw new Error("Album details currently unavailable.");
  }

  setClientCachedTrivia(artist, title, trivia);
  return trivia;
};

export const generateArtistNews = async (artists: string[]): Promise<string[]> => {
  if (artists.length === 0) return [];

  const data = await postGeminiEndpoint<{ news: string[] }>("/api/gemini/artist-news", {
    artists,
  });

  return Array.isArray(data?.news) ? data.news : [];
};