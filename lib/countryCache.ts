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

const pauseWithSignal = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (ms <= 0 || signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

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
  onBatch?: (updates: Record<number, string>, done: number, total: number, fetched: number) => void;
  onCooldown?: (cooldownSeconds: number | null) => void;
}): Promise<FetchCountriesResult> {
  const { releaseIds, token, signal, onBatch, onCooldown } = params;
  const cache = { ...loadCountryCache() };
  const cleanIds = Array.from(new Set(releaseIds.filter((id) => Number.isFinite(id) && id > 0)));
  const queue = cleanIds.filter((id) => !(String(id) in cache));
  const totalCount = queue.length;

  if (totalCount === 0) {
    return { fetched: 0, updated: {}, stoppedEarly: false, rateLimited: false };
  }

  // Steady pacing keeps throughput right under Discogs' rolling 60/min (token) or 25/min (guest) cap
  const concurrency = token ? 2 : 1;
  const updated: Record<number, string> = {};
  let pendingUpdates: Record<number, string> = {};
  let pendingSinceFlush = 0;
  let lastFlushTime = Date.now();

  let fetched = 0;
  let done = 0;
  let stoppedEarly = false;
  let rateLimited = false;
  let latestRateRemaining: number | null = null;
  let nextLaunchAt = Date.now();
  let cooldownUntil = 0;
  let cooldownsWithoutProgress = 0;
  let coolingNotified = false;

  const flush = (force = false) => {
    const now = Date.now();
    if (!force && pendingSinceFlush < 6 && now - lastFlushTime < 1200) {
      return;
    }
    if (pendingSinceFlush === 0 && !force) return;
    saveCountryCache(cache);
    const batchSnapshot = pendingUpdates;
    pendingUpdates = {};
    pendingSinceFlush = 0;
    lastFlushTime = now;
    onBatch?.(batchSnapshot, done, totalCount, fetched);
  };

  const getLaunchSpacingMs = (): number => {
    if (token) {
      if (latestRateRemaining !== null && latestRateRemaining <= 6) return 3000;
      if (latestRateRemaining !== null && latestRateRemaining <= 15) return 1600;
      return 1050;
    }
    if (latestRateRemaining !== null && latestRateRemaining <= 6) return 4500;
    return 2500;
  };

  const waitIfCoolingDown = async () => {
    while (!signal?.aborted && !rateLimited && cooldownUntil > Date.now()) {
      const remainingMs = cooldownUntil - Date.now();
      if (!coolingNotified) {
        coolingNotified = true;
        onCooldown?.(Math.max(1, Math.ceil(remainingMs / 1000)));
      }
      await pauseWithSignal(Math.min(remainingMs, 1000), signal);
      if (cooldownUntil > Date.now() && !signal?.aborted) {
        onCooldown?.(Math.max(1, Math.ceil((cooldownUntil - Date.now()) / 1000)));
      }
    }
    if (coolingNotified && cooldownUntil <= Date.now()) {
      coolingNotified = false;
      onCooldown?.(null);
    }
  };

  const worker = async () => {
    while (!signal?.aborted && !rateLimited) {
      await waitIfCoolingDown();
      if (signal?.aborted || rateLimited) break;

      const releaseId = queue.shift();
      if (releaseId === undefined) break;

      const spacing = getLaunchSpacingMs();
      const now = Date.now();
      const scheduledAt = Math.max(now, nextLaunchAt);
      nextLaunchAt = scheduledAt + spacing;
      const waitMs = scheduledAt - now;
      if (waitMs > 0) {
        await pauseWithSignal(waitMs, signal);
        if (signal?.aborted || rateLimited) {
          queue.unshift(releaseId);
          break;
        }
      }

      await waitIfCoolingDown();
      if (signal?.aborted || rateLimited) {
        queue.unshift(releaseId);
        break;
      }

      const result = await fetchReleaseDetailsWithMeta(releaseId, token, signal);

      if (result.rateRemaining !== null) {
        latestRateRemaining = result.rateRemaining;
      }

      if (signal?.aborted) {
        queue.unshift(releaseId);
        stoppedEarly = true;
        break;
      }

      if (result.status === 429) {
        // Re-queue so this release is never skipped, then coordinate a shared cooldown across all workers
        queue.push(releaseId);
        const alreadyCooling = cooldownUntil > Date.now();
        if (!alreadyCooling) {
          cooldownsWithoutProgress += 1;
          if (cooldownsWithoutProgress >= 6) {
            rateLimited = true;
            stoppedEarly = true;
            break;
          }
          const baseCooldownMs = Math.min(62_000, Math.max(15_000, result.retryAfterMs || 15_000));
          cooldownUntil = Date.now() + baseCooldownMs;
          nextLaunchAt = cooldownUntil;
        }
        flush(true);
        continue;
      }

      cooldownsWithoutProgress = 0;

      if (result.details) {
        const country = sanitizeCountryValue(result.details.country);
        cache[String(releaseId)] = country;
        if (country) {
          updated[releaseId] = country;
          pendingUpdates[releaseId] = country;
          fetched += 1;
        }
      } else if (result.status === 404) {
        cache[String(releaseId)] = '';
      }

      done += 1;
      pendingSinceFlush += 1;
      flush(false);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, totalCount) }, () => worker())
  );

  onCooldown?.(null);

  if (signal?.aborted) {
    stoppedEarly = true;
  }

  flush(true);

  return { fetched, updated, stoppedEarly, rateLimited };
}
