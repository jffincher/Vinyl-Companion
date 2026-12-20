import { RecordItem, Track } from '../types';
import { safeGetStorageItem, safeSetStorageItem } from './safeStorage';
import { fetchReleaseDetailsWithMeta, parseDurationToSeconds } from '../services/discogsService';

const TRACKLIST_CACHE_KEY = 'vinyl_tracklist_cache_v1';
const MAX_CACHED_RELEASES = 800;
const TRACKLIST_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days for verified tracklists
const EMPTY_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days before retrying empty Discogs tracklists

export interface CachedTracklistEntry {
  tracks: Track[];
  fetchedAt: number;
  noTracks?: boolean;
}

type TracklistCacheMap = Record<string, CachedTracklistEntry>;

let memoryCache: TracklistCacheMap | null = null;

function sanitizeTrackArray(raw: unknown): Track[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (t): t is Record<string, unknown> =>
        Boolean(t && typeof t === 'object' && typeof (t as Track).title === 'string' && (t as Track).title.trim().length > 0)
    )
    .map((t) => ({
      position: typeof t.position === 'string' ? t.position.trim() : '',
      title: String(t.title).trim(),
      duration: typeof t.duration === 'string' ? t.duration.trim() : '',
    }));
}

export function loadTracklistCache(): TracklistCacheMap {
  if (memoryCache) return memoryCache;
  if (typeof window === 'undefined') return {};

  try {
    const raw = safeGetStorageItem(TRACKLIST_CACHE_KEY);
    if (!raw) {
      memoryCache = {};
      return memoryCache;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      memoryCache = {};
      return memoryCache;
    }
    const now = Date.now();
    const cleaned: TracklistCacheMap = {};
    for (const [releaseKey, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as CachedTracklistEntry;
      const fetchedAt = typeof e.fetchedAt === 'number' ? e.fetchedAt : 0;
      const ttl = e.noTracks ? EMPTY_TTL_MS : TRACKLIST_TTL_MS;
      if (fetchedAt > 0 && now - fetchedAt < ttl) {
        const tracks = sanitizeTrackArray(e.tracks);
        cleaned[releaseKey] = {
          tracks,
          fetchedAt,
          ...(tracks.length === 0 ? { noTracks: true } : {}),
        };
      }
    }
    memoryCache = cleaned;
    return memoryCache;
  } catch {
    memoryCache = {};
    return memoryCache;
  }
}

export function saveTracklistCache(cache: TracklistCacheMap) {
  memoryCache = cache;
  if (typeof window === 'undefined') return;

  try {
    const entries = Object.entries(cache);
    let toPersist = cache;
    if (entries.length > MAX_CACHED_RELEASES) {
      // Keep the most recently fetched releases so 4,000+ record libraries stay well inside storage limits
      entries.sort((a, b) => (b[1].fetchedAt || 0) - (a[1].fetchedAt || 0));
      toPersist = Object.fromEntries(entries.slice(0, MAX_CACHED_RELEASES));
      memoryCache = toPersist;
    }
    safeSetStorageItem(TRACKLIST_CACHE_KEY, JSON.stringify(toPersist));
  } catch {
    // Ignore storage quota issues safely
  }
}

export function getCachedTracklistCount(): number {
  const cache = loadTracklistCache();
  return Object.values(cache).filter((entry) => entry.tracks.length > 0).length;
}

export function getCachedTracksForRecord(record: RecordItem): Track[] | null {
  const releaseId = Number(record.releaseId || record.id);
  if (Number.isFinite(releaseId) && releaseId > 0) {
    const cache = loadTracklistCache();
    const entry = cache[String(releaseId)];
    if (entry) {
      return entry.tracks;
    }
  }

  // Fallback to tracklist already attached to the in-memory collection item
  const inline = sanitizeTrackArray(record.tracklist);
  if (inline.length > 0) {
    return inline;
  }

  return null;
}

/**
 * Formats a Discogs position (e.g. "A1", "B2", "C3") into a readable side & position label
 * ONLY when Discogs actually provides a clear side prefix. Never invents sides.
 */
export function formatDiscogsSidePosition(position?: string): { sideLabel: string | null; positionLabel: string | null } {
  const pos = typeof position === 'string' ? position.trim() : '';
  if (!pos) return { sideLabel: null, positionLabel: null };

  // Match vinyl-style positions like "A1", "B2", "AA1", "A-1", "Side A 1"
  const vinylMatch = pos.match(/^([A-H]{1,2})[-.\s]?\d+[a-z]?$/i);
  if (vinylMatch) {
    return {
      sideLabel: `Side ${vinylMatch[1].toUpperCase()}`,
      positionLabel: pos.toUpperCase(),
    };
  }

  // Single side letter only (e.g. "A", "B")
  if (/^[A-H]$/i.test(pos)) {
    return {
      sideLabel: `Side ${pos.toUpperCase()}`,
      positionLabel: pos.toUpperCase(),
    };
  }

  // Non-standard positions (e.g. "1", "2", "1-1") are shown verbatim without inventing a vinyl side
  return {
    sideLabel: null,
    positionLabel: pos,
  };
}

export interface VerifiedTrackCandidate {
  record: RecordItem;
  tracks: Track[];
  totalVerifiedSeconds: number;
}

export interface ProgressiveTracklistProgress {
  checked: number;
  targetReleases: number;
  verifiedReleases: number;
  verifiedTracks: number;
  cachedHits: number;
  message: string;
}

export async function fetchTracklistsProgressively(options: {
  candidates: RecordItem[];
  targetVerifiedReleases: number;
  maxFetches: number;
  token?: string;
  signal?: AbortSignal;
  onProgress?: (progress: ProgressiveTracklistProgress) => void;
}): Promise<{
  verified: VerifiedTrackCandidate[];
  cachedHits: number;
  fetchedCount: number;
  skippedNoTracks: number;
  rateLimited: boolean;
}> {
  const { candidates, targetVerifiedReleases, maxFetches, token, signal, onProgress } = options;
  const cache = { ...loadTracklistCache() };

  const verified: VerifiedTrackCandidate[] = [];
  const toFetch: RecordItem[] = [];
  let cachedHits = 0;
  let skippedNoTracks = 0;

  // Deduplicate by exact Discogs releaseId so multiple pressings/copies never duplicate API calls
  const seenReleaseIds = new Set<number>();

  for (const record of candidates) {
    const releaseId = Number(record.releaseId || record.id);
    if (!Number.isFinite(releaseId) || releaseId <= 0 || seenReleaseIds.has(releaseId)) continue;
    seenReleaseIds.add(releaseId);

    const cacheKey = String(releaseId);
    const cached = cache[cacheKey];
    if (cached) {
      cachedHits += 1;
      if (cached.tracks.length > 0) {
        const totalVerifiedSeconds = cached.tracks.reduce(
          (acc, t) => acc + parseDurationToSeconds(t.duration || ''),
          0
        );
        verified.push({ record, tracks: cached.tracks, totalVerifiedSeconds });
      } else {
        skippedNoTracks += 1;
      }
      if (verified.length >= targetVerifiedReleases) break;
      continue;
    }

    // Also reuse any existing in-memory tracklist from the collection object and persist it cleanly
    const inline = sanitizeTrackArray(record.tracklist);
    if (inline.length > 0) {
      cachedHits += 1;
      cache[cacheKey] = { tracks: inline, fetchedAt: Date.now() };
      const totalVerifiedSeconds = inline.reduce(
        (acc, t) => acc + parseDurationToSeconds(t.duration || ''),
        0
      );
      verified.push({ record, tracks: inline, totalVerifiedSeconds });
      if (verified.length >= targetVerifiedReleases) break;
      continue;
    }

    toFetch.push(record);
  }

  const report = (checked: number, message: string) => {
    const verifiedTracks = verified.reduce((sum, item) => sum + item.tracks.length, 0);
    onProgress?.({
      checked,
      targetReleases: targetVerifiedReleases,
      verifiedReleases: verified.length,
      verifiedTracks,
      cachedHits,
      message,
    });
  };

  if (verified.length >= targetVerifiedReleases || toFetch.length === 0 || maxFetches <= 0) {
    if (cachedHits > 0) saveTracklistCache(cache);
    report(
      cachedHits,
      verified.length > 0
        ? `Using ${verified.length} cached Discogs tracklists...`
        : 'No tracklists available yet.'
    );
    return {
      verified,
      cachedHits,
      fetchedCount: 0,
      skippedNoTracks,
      rateLimited: false,
    };
  }

  const waitAbortable = (ms: number) =>
    new Promise<void>((resolve) => {
      if (ms <= 0 || signal?.aborted) {
        resolve();
        return;
      }
      const onAbort = () => {
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });

  let fetchedCount = 0;
  let rateLimited = false;
  let latestRemaining: number | null = null;
  let nextSlotAt = 0;
  let dirty = false;

  const BATCH_SIZE = 2; // Gentle concurrency for Discogs API limits on 4,000+ record libraries

  const fetchList = toFetch.slice(0, maxFetches);
  report(
    0,
    cachedHits > 0
      ? `Found ${verified.length} cached · loading more Discogs tracklists...`
      : 'Loading verified Discogs tracklists...'
  );

  for (let i = 0; i < fetchList.length; i += BATCH_SIZE) {
    if (signal?.aborted || verified.length >= targetVerifiedReleases || rateLimited) break;

    const batch = fetchList.slice(i, i + BATCH_SIZE);

    // Respect Discogs rate-limit headroom dynamically
    const minIntervalMs =
      latestRemaining === null
        ? token
          ? 250
          : 1100
        : latestRemaining > 18
        ? token
          ? 120
          : 900
        : latestRemaining > 8
        ? 1100
        : 2600;

    const now = Date.now();
    if (nextSlotAt > now) {
      await waitAbortable(nextSlotAt - now);
    }
    if (signal?.aborted) break;
    nextSlotAt = Date.now() + minIntervalMs;

    await Promise.all(
      batch.map(async (record) => {
        if (signal?.aborted || rateLimited) return;
        const releaseId = Number(record.releaseId || record.id);
        fetchedCount += 1;

        const res = await fetchReleaseDetailsWithMeta(releaseId, token, signal);
        if (signal?.aborted) return;

        if (res.rateRemaining !== null) {
          latestRemaining = res.rateRemaining;
        }

        if (res.status === 429) {
          rateLimited = true;
          return;
        }

        if (res.details && res.details.tracklist.length > 0) {
          const tracks = sanitizeTrackArray(res.details.tracklist);
          cache[String(releaseId)] = { tracks, fetchedAt: Date.now() };
          dirty = true;
          const totalVerifiedSeconds = tracks.reduce(
            (acc, t) => acc + parseDurationToSeconds(t.duration || ''),
            0
          );
          verified.push({ record, tracks, totalVerifiedSeconds });
        } else if (res.details || res.status === 404) {
          cache[String(releaseId)] = { tracks: [], fetchedAt: Date.now(), noTracks: true };
          dirty = true;
          skippedNoTracks += 1;
        }
      })
    );

    if (dirty) {
      saveTracklistCache(cache);
      dirty = false;
    }

    report(
      fetchedCount,
      `Checked ${fetchedCount} release${fetchedCount === 1 ? '' : 's'} · ${verified.length}/${targetVerifiedReleases} verified (${verified.reduce((s, v) => s + v.tracks.length, 0)} tracks)`
    );
  }

  if (dirty) {
    saveTracklistCache(cache);
  }

  return {
    verified,
    cachedHits,
    fetchedCount,
    skippedNoTracks,
    rateLimited,
  };
}
