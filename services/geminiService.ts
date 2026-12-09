import { RecordItem, MixTrack } from "../types";
import { VinylFormatFilter } from "./formatUtils";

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
    throw new Error(data?.error || `Request failed with status ${response.status}`);
  }

  return data as T;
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

  return postGeminiEndpoint<{ name: string; description: string; tracks: MixTrack[] }>(
    "/api/gemini/playlist",
    {
      collection,
      genre,
      vibe,
      trackCount,
      formatFilter,
    }
  );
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

  return postGeminiEndpoint<{
    name: string;
    description: string;
    tracks: MixTrack[];
    estimatedTotalTime: number;
  }>("/api/gemini/dj-set", {
    collection,
    genre,
    totalMinutes,
    similarity,
    formatFilter,
  });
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