import { RecordItem } from '../types';
import { safeGetStorageItem, safeSetStorageItem } from './safeStorage';
import { fetchReleaseDetailsWithMeta } from '../services/discogsService';

const COUNTRY_CACHE_KEY = 'vinyl_country_cache_v1';
const MAX_CACHED_RELEASES = 5000;

export type CountryCacheMap = Record<string, string>;

let memoryCache: CountryCacheMap | null = null;

function sanitizeCountryValue(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim();
}

export function loadCountryCache(): CountryCacheMap {
  if (memoryCache) return memoryCache;
  if (typeof window === 'undefined') return {};

  try {
    const raw = safeGetStorageItem(COUNTRY_CACHE_KEY);
    if (!raw) {
      memoryCache = {};
      return memoryCache;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      memoryCache = {};
      return memoryCache;
    }
    const cleaned: CountryCacheMap = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === 'string') {
        cleaned[key] = val.trim();
      }
    }
    memoryCache = cleaned;
    return memoryCache;
  } catch {
    memoryCache = {};
    return memoryCache;
  }
}

export function saveCountryCache(cache: CountryCacheMap) {
  memoryCache = cache;
  if (typeof window === 'undefined') return;

  try {
    const entries = Object.entries(cache);
    const toPersist =
      entries.length > MAX_CACHED_RELEASES
        ? Object.fromEntries(entries.slice(entries.length - MAX_CACHED_RELEASES))
        : cache;
    memoryCache = toPersist;
    safeSetStorageItem(COUNTRY_CACHE_KEY, JSON.stringify(toPersist));
  } catch {
    // Ignore storage quota errors safely
  }
}

export function setCachedCountry(releaseId: number, country: string) {
  const id = Number(releaseId);
  if (!Number.isFinite(id) || id <= 0) return;
  const cache = { ...loadCountryCache() };
  cache[String(id)] = sanitizeCountryValue(country);
  saveCountryCache(cache);
}

export function getCountryForRecord(record: RecordItem, cache?: CountryCacheMap): string {
  const direct = sanitizeCountryValue(record?.country);
  if (direct) return direct;
  const map = cache ?? loadCountryCache();
  const rid = Number(record?.releaseId || record?.id);
  if (Number.isFinite(rid) && rid > 0 && typeof map[String(rid)] === 'string') {
    return map[String(rid)].trim();
  }
  return '';
}

export function mergeCountriesIntoCollection(collection: RecordItem[]): RecordItem[] {
  const cache = loadCountryCache();
  let changed = false;
  const merged = collection.map((item) => {
    if (!item) return item;
    const direct = sanitizeCountryValue(item.country);
    if (direct) return item;
    const rid = Number(item.releaseId || item.id);
    const cached = Number.isFinite(rid) && rid > 0 ? cache[String(rid)] : undefined;
    if (typeof cached === 'string' && cached.trim()) {
      changed = true;
      return { ...item, country: cached.trim() };
    }
    return item;
  });
  return changed ? merged : collection;
}

export interface CollectionCountrySummary {
  countries: Array<{ country: string; count: number }>;
  knownCount: number;
  unknownCount: number;
  missingReleaseIds: number[];
}

export function getCollectionCountryCounts(
  collection: RecordItem[],
  cacheOverride?: CountryCacheMap
): CollectionCountrySummary {
  const cache = cacheOverride ?? loadCountryCache();
  const counts = new Map<string, number>();
  const missingSet = new Set<number>();
  let knownCount = 0;
  let unknownCount = 0;

  for (const record of collection) {
    if (!record) continue;
    const country = getCountryForRecord(record, cache);
    if (country) {
      knownCount++;
      counts.set(country, (counts.get(country) || 0) + 1);
    } else {
      unknownCount++;
      const rid = Number(record.releaseId || record.id);
      // Only queue releases that haven't already been checked (empty string in cache = checked, blank on Discogs)
      if (Number.isFinite(rid) && rid > 0 && !(String(rid) in cache)) {
        missingSet.add(rid);
      }
    }
  }

  const countries = Array.from(counts.entries())
    .map(([country, count]) => ({ country, count }))
    .sort((a, b) => (b.count - a.count) || a.country.localeCompare(b.country));

  return {
    countries,
    knownCount,
    unknownCount,
    missingReleaseIds: Array.from(missingSet),
  };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface FetchCountriesResult {
  fetched: number;
  updated: Record<number, string>;
  stoppedEarly: boolean;
  rateLimited: boolean;
}

export async function fetchMissingCountriesProgressively(params: {
  releaseIds: number[];
  token?: string;
  signal?: AbortSignal;
  onBatch?: (updates: Record<number, string>, done: number, total: number) => void;
}): Promise<FetchCountriesResult> {
  const { releaseIds, token, signal, onBatch } = params;
  const cache = { ...loadCountryCache() };
  const cleanIds = Array.from(new Set(releaseIds.filter((id) => Number.isFinite(id) && id > 0)));
  const queue = cleanIds.filter((id) => !(String(id) in cache));

  if (queue.length === 0) {
    return { fetched: 0, updated: {}, stoppedEarly: false, rateLimited: false };
  }

  const BATCH_SIZE = 2;
  const updated: Record<number, string> = {};
  let fetched = 0;
  let done = 0;
  let stoppedEarly = false;
  let rateLimited = false;

  for (let i = 0; i < queue.length; i += BATCH_SIZE) {
    if (signal?.aborted) {
      stoppedEarly = true;
      break;
    }

    const batch = queue.slice(i, i + BATCH_SIZE);
    let minRateRemaining: number | null = null;
    let hit429 = false;
    const batchUpdates: Record<number, string> = {};

    const results = await Promise.all(
      batch.map((releaseId) => fetchReleaseDetailsWithMeta(releaseId, token, signal))
    );

    results.forEach((result, idx) => {
      const releaseId = batch[idx];
      if (result.rateRemaining !== null) {
        minRateRemaining =
          minRateRemaining === null ? result.rateRemaining : Math.min(minRateRemaining, result.rateRemaining);
      }
      if (result.status === 429) {
        hit429 = true;
        return;
      }
      if (result.details) {
        const country = sanitizeCountryValue(result.details.country);
        cache[String(releaseId)] = country;
        if (country) {
          updated[releaseId] = country;
          batchUpdates[releaseId] = country;
          fetched++;
        }
      } else if (result.status === 404) {
        cache[String(releaseId)] = '';
      }
      done++;
    });

    saveCountryCache(cache);
    onBatch?.(batchUpdates, done, queue.length);

    if (hit429) {
      rateLimited = true;
      stoppedEarly = true;
      break;
    }

    if (i + BATCH_SIZE < queue.length && !signal?.aborted) {
      // Gentle Discogs rate limiting tuned to X-Discogs-Ratelimit-Remaining
      const baseDelay = token ? 1100 : 2500;
      const adaptiveDelay =
        minRateRemaining !== null && minRateRemaining <= 6
          ? Math.max(baseDelay, 3800)
          : minRateRemaining !== null && minRateRemaining <= 15
          ? Math.max(baseDelay, 2000)
          : baseDelay;
      await pause(adaptiveDelay);
    }
  }

  return { fetched, updated, stoppedEarly, rateLimited };
}
