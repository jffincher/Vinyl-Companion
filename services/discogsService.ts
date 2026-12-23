import { RecordItem } from '../types';
import { safeGetStorageItem, safeSetStorageItem } from '../lib/safeStorage';

const MAX_RETRIES = 3;

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function callDiscogsProxy(
  payload: Record<string, unknown>,
  signal?: AbortSignal
): Promise<Response | null> {
  if (signal?.aborted) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }
  try {
    return await fetch('/api/discogs', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch {
    return null;
  }
}

export const fetchDiscogsCollection = async (
  username: string, 
  token?: string,
  onProgress?: (message: string) => void,
  existingCollection: RecordItem[] = []
): Promise<RecordItem[]> => {
  let newItems: RecordItem[] = [];
  let page = 1;
  let hasMore = true;
  let totalPages = 0;

  const cleanUsername = username.trim();
  const cleanToken = token?.trim() || undefined;

  const requestDelay = cleanToken ? 1050 : 2200; 

  const existingIds = new Set(existingCollection.map(item => item.id));

  try {
    while (hasMore) {
      let attempt = 0;
      let success = false;

      while (attempt < MAX_RETRIES && !success) {
        try {
          if (onProgress) {
            const progressMsg = totalPages > 0 
              ? `Syncing page ${page} of ${totalPages}... (${newItems.length + existingCollection.length} total)` 
              : `Accessing collection (page ${page})...`;
            onProgress(progressMsg);
          }

          if (page > 1 || attempt > 0) await delay(requestDelay);

          const response = await callDiscogsProxy({
            action: 'collection',
            username: cleanUsername,
            page,
            token: cleanToken,
          });

          if (!response) {
            const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
            throw new Error(
              offline
                ? "You appear to be offline. Could not connect to Discogs."
                : "Could not reach the Discogs proxy right now."
            );
          }

          if (!response.ok) {
            if (response.status === 429) {
              const waitTime = 10000 * (attempt + 1);
              await delay(waitTime);
              attempt++;
              continue;
            }
            if (response.status === 404) throw new Error("Discogs user not found. Please check the username.");
            if (response.status === 401) throw new Error("Invalid API token. Please check your Discogs settings.");
            if (response.status === 403) throw new Error("This collection is private. You need a valid API token to view it.");
            throw new Error(`Discogs API error: ${response.status}`);
          }

          const data = await response.json();
          if (data.pagination) totalPages = data.pagination.pages;

          const releases = data.releases || [];
          if (releases.length === 0) {
            hasMore = false;
            success = true;
            break;
          }

          const pageItems = releases.map((item: any) => {
            const info = item.basic_information;
            if (!info) return null;

            const formatsList = info.formats || [];
            let format = "Unknown";
            if (formatsList.length > 0) {
              const allFmtParts: string[] = [];
              formatsList.forEach((fmt: any) => {
                const parts = [
                  fmt.name,
                  ...(Array.isArray(fmt.descriptions) ? fmt.descriptions : []),
                  fmt.text
                ].filter(Boolean);
                if (parts.length > 0) {
                  allFmtParts.push(parts.join(', '));
                }
              });
              format = allFmtParts.length > 0 ? allFmtParts.join('; ') : "Vinyl";
            }
            const artist = info.artists?.map((a: any) => a.name).join(', ') || "Unknown Artist";

            const rawCover = info.cover_image || info.thumb || '';
            const coverImage = typeof rawCover === 'string' && rawCover.startsWith('http://')
              ? rawCover.replace(/^http:\/\//i, 'https://')
              : rawCover;

            return {
              id: Number(item.id) || Number(info.id) || 0,
              releaseId: Number(info.id) || Number(item.id) || 0,
              title: typeof info.title === 'string' && info.title.trim() ? info.title : "Untitled",
              artist: artist,
              year: Number.isFinite(Number(info.year)) ? Number(info.year) : 0,
              genre: Array.isArray(info.genres)
                ? info.genres.filter((g: unknown): g is string => typeof g === 'string')
                : [],
              styles: Array.isArray(info.styles)
                ? info.styles.filter((s: unknown): s is string => typeof s === 'string')
                : [],
              format: format,
              coverImage,
              addedDate: typeof item.date_added === 'string' ? item.date_added : '',
              ...(typeof info.country === 'string' && info.country.trim()
                ? { country: info.country.trim() }
                : {}),
            };
          }).filter((item: any): item is RecordItem => item !== null);

          const uniqueNewItems = pageItems.filter((item: RecordItem) => !existingIds.has(item.id));
          
          if (uniqueNewItems.length > 0) newItems = [...newItems, ...uniqueNewItems];

          if (uniqueNewItems.length === 0 && existingCollection.length > 0 && page > 1) {
            hasMore = false;
          } else if (page < totalPages) {
            page++;
          } else {
            hasMore = false;
          }
          
          success = true;
        } catch (error: any) {
          if (attempt === MAX_RETRIES - 1) throw error;
          attempt++;
          await delay(2000 * attempt);
        }
      }
    }
  } catch (err: any) {
    if (newItems.length > 0) {
        const merged = [...newItems, ...existingCollection];
        const uniqueMap = new Map();
        merged.forEach(item => uniqueMap.set(item.id, item));
        return Array.from(uniqueMap.values());
    }
    throw err;
  }

  const merged = [...newItems, ...existingCollection];
  const uniqueMap = new Map();
  merged.forEach(item => uniqueMap.set(item.id, item));
  return Array.from(uniqueMap.values());
};

export interface PriceSuggestions {
  min: number;
  median: number;
  max: number;
  currency: string;
  source?: 'price_guide' | 'listing';
  fetchedAt?: number;
}

const USD_RATES: Record<string, number> = {
  USD: 1,
  GBP: 1.27,
  EUR: 1.08,
  CAD: 0.72,
  AUD: 0.65,
  JPY: 0.0066,
  CHF: 1.13,
  SEK: 0.092,
};

export const convertCurrency = (
  amount: number,
  fromCurrency: string = 'USD',
  toCurrency: 'USD' | 'GBP' = 'USD'
): number => {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return 0;
  const from = (typeof fromCurrency === 'string' && fromCurrency ? fromCurrency : 'USD').toUpperCase();
  if (from === toCurrency) return Math.round(amount);

  const fromToUsd = USD_RATES[from] ?? 1;
  const usdAmount = amount * fromToUsd;
  const targetRate = USD_RATES[toCurrency] ?? 1;
  return Math.round(usdAmount / targetRate);
};

function detectCurrencyCode(rawVal: unknown): string {
  if (typeof rawVal !== 'string') return 'USD';
  if (rawVal.includes('£') || /\bGBP\b/i.test(rawVal)) return 'GBP';
  if (rawVal.includes('€') || /\bEUR\b/i.test(rawVal)) return 'EUR';
  if (/CA\$|CAD/i.test(rawVal)) return 'CAD';
  if (/A\$|AUD/i.test(rawVal)) return 'AUD';
  if (rawVal.includes('¥') || /\bJPY\b/i.test(rawVal)) return 'JPY';
  if (/\bCHF\b/i.test(rawVal)) return 'CHF';
  if (/\bSEK\b/i.test(rawVal)) return 'SEK';
  return 'USD';
}

function parseDiscogsCurrencyValue(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val !== 'string') return 0;

  const cleaned = val.replace(/[^0-9.,]/g, '').trim();
  if (!cleaned) return 0;

  // Handle European format like "1.234,56" vs US/UK format "1,234.56"
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      return parseFloat(cleaned.replace(/\./g, '').replace(',', '.')) || 0;
    }
    return parseFloat(cleaned.replace(/,/g, '')) || 0;
  }

  if (cleaned.includes(',') && !cleaned.includes('.')) {
    const parts = cleaned.split(',');
    if (parts[parts.length - 1].length <= 2) {
      return parseFloat(cleaned.replace(',', '.')) || 0;
    }
    return parseFloat(cleaned.replace(/,/g, '')) || 0;
  }

  return parseFloat(cleaned) || 0;
}

export const LIVE_PRICES_STORAGE_KEY = 'vinyllens_live_prices_v1';
export const LIVE_PRICES_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function loadCachedLivePrices(): Record<number, PriceSuggestions> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = safeGetStorageItem(LIVE_PRICES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PriceSuggestions>;
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const valid: Record<number, PriceSuggestions> = {};
    for (const [idStr, val] of Object.entries(parsed)) {
      const id = Number(idStr);
      if (
        Number.isFinite(id) &&
        val &&
        typeof val === 'object' &&
        typeof val.median === 'number' &&
        Number.isFinite(val.median) &&
        (!val.fetchedAt || now - val.fetchedAt < LIVE_PRICES_CACHE_TTL_MS)
      ) {
        valid[id] = {
          min: typeof val.min === 'number' && Number.isFinite(val.min) ? val.min : 0,
          median: val.median,
          max: typeof val.max === 'number' && Number.isFinite(val.max) ? val.max : 0,
          currency: typeof val.currency === 'string' && val.currency ? val.currency : 'USD',
          source: val.source,
          fetchedAt: typeof val.fetchedAt === 'number' ? val.fetchedAt : undefined,
        };
      }
    }
    return valid;
  } catch {
    return {};
  }
}

export function saveCachedLivePrices(prices: Record<number, PriceSuggestions>) {
  if (typeof window === 'undefined') return;
  try {
    safeSetStorageItem(LIVE_PRICES_STORAGE_KEY, JSON.stringify(prices));
  } catch {
    // Ignore storage quota errors
  }
}

function parseRateRemaining(response: Response): number | null {
  const raw = response.headers.get('X-Discogs-Ratelimit-Remaining');
  if (raw === null) return null;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

export const fetchReleasePriceSuggestionsWithMeta = async (
  releaseId: number,
  token: string,
  signal?: AbortSignal,
  allowListingFallback = true
): Promise<{ data: PriceSuggestions | null; rateRemaining: number | null; retryAfterMs?: number }> => {
  const cleanToken = token?.trim().replace(/[^\x21-\x7E]/g, '');
  if (!cleanToken || !releaseId) return { data: null, rateRemaining: null };

  let lastRemaining: number | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) return { data: null, rateRemaining: lastRemaining };
    try {
      const response = await callDiscogsProxy(
        {
          action: 'price_suggestions',
          releaseId,
          token: cleanToken,
        },
        signal
      );

      if (!response) {
        if (signal?.aborted || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
          return { data: null, rateRemaining: lastRemaining };
        }
        if (attempt === 0) {
          await delay(500);
          continue;
        }
        return { data: null, rateRemaining: lastRemaining };
      }

      const rem = parseRateRemaining(response);
      if (rem !== null) lastRemaining = rem;

      if (response.status === 429) {
        const retryAfterSec = Math.min(20, parseInt(response.headers.get('Retry-After') || '4', 10) || 4);
        if (attempt === 0) {
          await delay(retryAfterSec * 1000 + 250);
          continue;
        }
        return { data: null, rateRemaining: 0, retryAfterMs: retryAfterSec * 1000 + 250 };
      }

      if (response.status === 401 || response.status === 403) {
        throw new Error('Invalid or unauthorized Discogs API token.');
      }

      if (response.ok) {
        const data = await response.json();
        const entries = Object.entries(data || {}).filter(
          ([, v]: [string, any]) => v && typeof v.value === 'number' && v.value > 0
        ) as [string, { value: number; currency?: string }][];

        if (entries.length > 0) {
          const values = entries.map(([, v]) => v.value).sort((a, b) => a - b);
          const vgPlus = entries.find(([grade]) => grade.includes('Very Good Plus'))?.[1]?.value;
          const nm = entries.find(([grade]) => grade.includes('Near Mint'))?.[1]?.value;
          const vg = entries.find(([grade]) => grade === 'Very Good (VG)')?.[1]?.value;
          const medianVal = vgPlus ?? nm ?? vg ?? values[Math.floor(values.length / 2)];
          const currency = entries[0]?.[1]?.currency || 'USD';

          return {
            data: {
              min: Math.round(values[0] * 100) / 100,
              median: Math.round(medianVal * 100) / 100,
              max: Math.round(values[values.length - 1] * 100) / 100,
              currency,
              source: 'price_guide',
              fetchedAt: Date.now(),
            },
            rateRemaining: lastRemaining,
          };
        }
      }

      // Only check marketplace stats when headroom permits or specifically requested
      if (allowListingFallback && (lastRemaining === null || lastRemaining > 8)) {
        const statsRes = await callDiscogsProxy(
          {
            action: 'marketplace_stats',
            releaseId,
            token: cleanToken,
          },
          signal
        );

        if (statsRes) {
          const statsRem = parseRateRemaining(statsRes);
          if (statsRem !== null) lastRemaining = statsRem;
          if (statsRes.ok) {
            const statsData = await statsRes.json();
            const lowest = statsData?.lowest_price?.value;
            if (typeof lowest === 'number' && lowest > 0) {
              return {
                data: {
                  min: Math.round(lowest * 0.85 * 100) / 100,
                  median: Math.round(lowest * 100) / 100,
                  max: Math.round(lowest * 1.45 * 100) / 100,
                  currency: statsData?.lowest_price?.currency || 'USD',
                  source: 'listing',
                  fetchedAt: Date.now(),
                },
                rateRemaining: lastRemaining,
              };
            }
          }
        }
      }

      return { data: null, rateRemaining: lastRemaining };
    } catch (err: any) {
      if (signal?.aborted || err?.name === 'AbortError') {
        return { data: null, rateRemaining: lastRemaining };
      }
      if (err?.message?.includes('unauthorized') || err?.message?.includes('Invalid')) {
        throw err;
      }
      if (attempt === 0) await delay(500);
    }
  }

  return { data: null, rateRemaining: lastRemaining };
};

export const fetchReleasePriceSuggestions = async (
  releaseId: number,
  token: string,
  signal?: AbortSignal
): Promise<PriceSuggestions | null> => {
  const result = await fetchReleasePriceSuggestionsWithMeta(releaseId, token, signal, true);
  return result.data;
};

export const fetchCollectionValue = async (
  username: string,
  token: string,
  signal?: AbortSignal
): Promise<PriceSuggestions | null> => {
  const cleanToken = token?.trim().replace(/[^\x21-\x7E]/g, '');
  if (!cleanToken || !username) return null;
  
  try {
    const response = await callDiscogsProxy(
      {
        action: 'collection_value',
        username: username.trim(),
        token: cleanToken,
      },
      signal
    );
    
    if (!response || !response.ok) return null;
    
    const data = await response.json();
    const detectedCurrency = detectCurrencyCode(data.median || data.minimum || data.maximum);

    return {
      min: parseDiscogsCurrencyValue(data.minimum),
      median: parseDiscogsCurrencyValue(data.median),
      max: parseDiscogsCurrencyValue(data.maximum),
      currency: detectedCurrency,
    };
  } catch {
    return null;
  }
};

export const getEstimateData = (item: RecordItem) => {
  // Placeholder estimate only used when a record has not yet been scanned against live Discogs pricing
  const safeId = Math.abs(Number(item?.id) || 0);
  const safeYear = Number(item?.year) || 0;
  const base = (safeId % 50) + 15;
  const ageMultiplier = safeYear > 0 && safeYear < 1980 ? 1.8 : safeYear > 0 && safeYear < 2000 ? 1.4 : 1;
  const estimatedMedian = Math.floor(base * 1.2 * ageMultiplier);

  return {
    min: Math.floor(estimatedMedian * 0.6),
    median: estimatedMedian,
    max: Math.floor(estimatedMedian * 2.5),
  };
};

export const parseDurationToSeconds = (duration: string): number => {
  if (!duration || typeof duration !== 'string') return 0;
  const parts = duration.trim().split(':').map(p => Number(p.trim()));
  if (parts.some(n => !Number.isFinite(n) || n < 0)) return 0;
  if (parts.length === 2) {
    return Math.round((parts[0] * 60) + parts[1]);
  } else if (parts.length === 3) {
    return Math.round((parts[0] * 3600) + (parts[1] * 60) + parts[2]);
  }
  return 0;
};

export interface ReleaseDetailsMetaResult {
  details: {
    labels: string[];
    tracklist: { position: string; title: string; duration: string }[];
    notes?: string;
    country?: string;
  } | null;
  rateRemaining: number | null;
  retryAfterMs?: number;
  status: number | null;
}

export const fetchReleaseDetailsWithMeta = async (
  releaseId: number,
  token?: string,
  signal?: AbortSignal
): Promise<ReleaseDetailsMetaResult> => {
  if (!releaseId || !Number.isFinite(releaseId)) {
    return { details: null, rateRemaining: null, status: null };
  }

  let lastRemaining: number | null = null;
  let lastStatus: number | null = null;
  const cleanToken = token?.trim().replace(/[^\x21-\x7E]/g, '') || undefined;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal?.aborted) {
      return { details: null, rateRemaining: lastRemaining, status: lastStatus };
    }
    try {
      const response = await callDiscogsProxy(
        {
          action: 'release_details',
          releaseId,
          token: cleanToken,
        },
        signal
      );

      if (!response) {
        return { details: null, rateRemaining: lastRemaining, status: null };
      }

      lastStatus = response.status;
      const rem = parseRateRemaining(response);
      if (rem !== null) lastRemaining = rem;

      if (response.status === 429) {
        const retryAfterSec = Math.min(20, parseInt(response.headers.get('Retry-After') || '4', 10) || 4);
        const retryAfterMs = retryAfterSec * 1000 + 300;
        if (attempt === 0 && !signal?.aborted) {
          await delay(retryAfterMs);
          continue;
        }
        return { details: null, rateRemaining: 0, retryAfterMs, status: 429 };
      }

      if (response.status === 401 || response.status === 403 || response.status === 404) {
        return { details: null, rateRemaining: lastRemaining, status: response.status };
      }

      if (!response.ok) {
        return { details: null, rateRemaining: lastRemaining, status: response.status };
      }

      const data = await response.json();
      const rawLabels: string[] = Array.isArray(data?.labels)
        ? data.labels
            .map((l: any) => l?.name)
            .filter((n: unknown): n is string => typeof n === 'string' && n.trim().length > 0)
        : [];

      // Keep only real tracks from Discogs (exclude heading/index markers), preserving exact text verbatim
      const rawTracklist = Array.isArray(data?.tracklist) ? data.tracklist : [];
      const tracklist = rawTracklist
        .filter((t: any) => {
          if (!t || typeof t !== 'object') return false;
          if (typeof t.type_ === 'string' && t.type_.toLowerCase() !== 'track') return false;
          return typeof t.title === 'string' && t.title.trim().length > 0;
        })
        .map((t: any) => ({
          position: typeof t.position === 'string' ? t.position.trim() : '',
          title: t.title.trim(),
          duration: typeof t.duration === 'string' ? t.duration.trim() : '',
        }));

      return {
        details: {
          labels: Array.from(new Set(rawLabels)),
          tracklist,
          notes: typeof data?.notes === 'string' ? data.notes : undefined,
          country: typeof data?.country === 'string' && data.country.trim() ? data.country.trim() : undefined,
        },
        rateRemaining: lastRemaining,
        status: response.status,
      };
    } catch {
      if (signal?.aborted) {
        return { details: null, rateRemaining: lastRemaining, status: lastStatus };
      }
      if (attempt === 0) await delay(800);
    }
  }

  return { details: null, rateRemaining: lastRemaining, status: lastStatus };
};

export const fetchReleaseDetails = async (releaseId: number, token?: string): Promise<any | null> => {
  const result = await fetchReleaseDetailsWithMeta(releaseId, token);
  return result.details;
};

export interface DiscogsBarcodeResult {
  id: number;
  rawTitle: string;
  artist: string;
  albumTitle: string;
  year: string;
  country: string;
  formats: string[];
  labels: string[];
  catno: string;
  coverImage: string;
  discogsUrl: string;
  isVinyl: boolean;
  communityHave?: number;
  communityWant?: number;
}

function splitDiscogsSearchTitle(raw: string): { artist: string; albumTitle: string } {
  const sepIndex = raw.indexOf(' - ');
  if (sepIndex > 0) {
    return {
      artist: raw.slice(0, sepIndex).trim(),
      albumTitle: raw.slice(sepIndex + 3).trim(),
    };
  }
  return { artist: 'Unknown Artist', albumTitle: raw.trim() || 'Untitled Release' };
}

export const searchDiscogsByBarcode = async (
  barcode: string,
  token: string,
  signal?: AbortSignal
): Promise<DiscogsBarcodeResult[]> => {
  const cleanToken = token?.trim().replace(/[^\x21-\x7E]/g, '');
  const compactBarcode = barcode.replace(/\s+/g, '').trim();
  if (!compactBarcode) {
    throw new Error('Please scan or enter a barcode.');
  }
  if (!cleanToken) {
    throw new Error('Add your Discogs API Token to search barcodes on Discogs.');
  }

  const response = await callDiscogsProxy(
    {
      action: 'barcode_search',
      barcode: compactBarcode,
      token: cleanToken,
    },
    signal
  );

  if (!response) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    throw new Error(
      offline
        ? 'You appear to be offline. Could not connect to Discogs.'
        : 'Could not reach Discogs right now.'
    );
  }

  if (response.status === 401 || response.status === 403) {
    throw new Error('Your Discogs API token is missing or invalid.');
  }

  if (response.status === 429) {
    throw new Error('Discogs rate limit reached. Please wait a few seconds and try again.');
  }

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(errBody?.error || `Discogs search failed (${response.status}).`);
  }

  const data = await response.json();
  const rawResults = Array.isArray(data?.results) ? data.results : [];

  const mapped: DiscogsBarcodeResult[] = rawResults
    .filter((r: any) => typeof r?.id === 'number' && r.id > 0)
    .map((r: any) => {
      const rawTitle = typeof r.title === 'string' ? r.title : 'Untitled Release';
      const { artist, albumTitle } = splitDiscogsSearchTitle(rawTitle);
      const formats: string[] = Array.isArray(r.format)
        ? r.format.filter((f: unknown): f is string => typeof f === 'string')
        : [];
      const labels: string[] = Array.isArray(r.label)
        ? r.label.filter((l: unknown): l is string => typeof l === 'string')
        : [];

      const rawCover =
        (typeof r.cover_image === 'string' && r.cover_image) ||
        (typeof r.thumb === 'string' && r.thumb) ||
        '';
      const normalizedCover = rawCover.startsWith('http://')
        ? rawCover.replace(/^http:\/\//i, 'https://')
        : rawCover;

      const formatJoined = formats.join(' ').toLowerCase();
      const isVinyl =
        formatJoined.includes('vinyl') ||
        formatJoined.includes('lp') ||
        formatJoined.includes('7"') ||
        formatJoined.includes('10"') ||
        formatJoined.includes('12"') ||
        formatJoined.includes('picture disc');

      return {
        id: r.id,
        rawTitle,
        artist,
        albumTitle,
        year: r.year ? String(r.year) : '',
        country: typeof r.country === 'string' ? r.country : '',
        formats,
        labels: Array.from(new Set(labels)).slice(0, 3),
        catno: typeof r.catno === 'string' ? r.catno : '',
        coverImage: normalizedCover,
        discogsUrl: `https://www.discogs.com/release/${r.id}`,
        isVinyl,
        communityHave: typeof r.community?.have === 'number' ? r.community.have : undefined,
        communityWant: typeof r.community?.want === 'number' ? r.community.want : undefined,
      };
    });

  // Prioritize Vinyl pressings at the top
  return mapped.sort((a, b) => Number(b.isVinyl) - Number(a.isVinyl));
};
