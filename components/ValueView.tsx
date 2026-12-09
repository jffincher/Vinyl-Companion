'use client';
import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { RecordItem } from '../types';
import {
  fetchReleasePriceSuggestions,
  PriceSuggestions,
  fetchCollectionValue,
  getEstimateData,
  convertCurrency,
} from '../services/discogsService';
import { triggerHaptic } from '../services/haptics';
import { Key, X, ExternalLink, Check, RefreshCw, Disc3, Search, Play, Pause } from 'lucide-react';

interface ValueViewProps {
  collection: RecordItem[];
  token?: string;
  username?: string;
  onUpdateToken?: (token: string) => void;
}

type SortMetric = 'median' | 'max' | 'min';

const LIVE_PRICES_STORAGE_KEY = 'vinyllens_live_prices_v1';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function loadCachedPrices(): Record<number, PriceSuggestions> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LIVE_PRICES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PriceSuggestions>;
    const now = Date.now();
    const valid: Record<number, PriceSuggestions> = {};
    for (const [idStr, val] of Object.entries(parsed || {})) {
      const id = Number(idStr);
      if (
        Number.isFinite(id) &&
        val &&
        typeof val.median === 'number' &&
        (!val.fetchedAt || now - val.fetchedAt < CACHE_TTL_MS)
      ) {
        valid[id] = val;
      }
    }
    return valid;
  } catch {
    return {};
  }
}

function saveCachedPrices(prices: Record<number, PriceSuggestions>) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LIVE_PRICES_STORAGE_KEY, JSON.stringify(prices));
  } catch {
    // Ignore storage quota errors
  }
}

export const ValueView: React.FC<ValueViewProps> = ({
  collection,
  token: propToken,
  username: propUsername,
  onUpdateToken,
}) => {
  const [currency, setCurrency] = useState<'USD' | 'GBP'>('USD');
  const [apiToken, setApiToken] = useState<string>(propToken || '');
  const [tokenInput, setTokenInput] = useState<string>('');
  const [showTokenModal, setShowTokenModal] = useState<boolean>(false);
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  // Live per-release pricing keyed by releaseId (persisted across reloads)
  const [livePrices, setLivePrices] = useState<Record<number, PriceSuggestions>>(() =>
    loadCachedPrices()
  );
  const [loadingPrices, setLoadingPrices] = useState<Record<number, boolean>>({});
  const [realCollectionValue, setRealCollectionValue] = useState<PriceSuggestions | null>(null);
  const [isLoadingRealValue, setIsLoadingRealValue] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [confirmRemoveToken, setConfirmRemoveToken] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});

  // Sorting, filtering & background scan controls
  const [sortMetric, setSortMetric] = useState<SortMetric>('median');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showAllAssets, setShowAllAssets] = useState<boolean>(false);
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanPaused, setScanPaused] = useState<boolean>(false);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });

  const scanAbortControllerRef = useRef<AbortController | null>(null);
  const scanRunningRef = useRef<boolean>(false);
  const livePricesRef = useRef<Record<number, PriceSuggestions>>(livePrices);

  useEffect(() => {
    livePricesRef.current = livePrices;
  }, [livePrices]);

  const showToast = useCallback((msg: string) => {
    setStatusToast(msg);
    setTimeout(() => {
      setStatusToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  const loadRealCollectionValue = useCallback(
    async (user: string, token: string, signal?: AbortSignal) => {
      setIsLoadingRealValue(true);
      try {
        const val = await fetchCollectionValue(user, token, signal);
        if (val && !signal?.aborted) setRealCollectionValue(val);
      } catch {
        // Ignore cancelled or transient collection value fetch errors
      } finally {
        if (!signal?.aborted) setIsLoadingRealValue(false);
      }
    },
    []
  );

  useEffect(() => {
    const controller = new AbortController();
    if (typeof window !== 'undefined') {
      const token = propToken || localStorage.getItem('discogs_token') || '';
      const user = propUsername || localStorage.getItem('discogs_username') || '';
      const savedCurrency = localStorage.getItem('vinyl_currency');
      setCurrency(savedCurrency === 'GBP' ? 'GBP' : 'USD');
      setApiToken(token);
      setTokenInput(token);

      if (token && user && user !== 'Demo Collector') {
        loadRealCollectionValue(user, token, controller.signal);
      }
    }
    return () => controller.abort();
  }, [propToken, propUsername, loadRealCollectionValue]);

  const uniqueReleaseIds = useMemo(() => {
    const seen = new Set<number>();
    const ids: number[] = [];
    for (const item of collection) {
      const rid = item.releaseId || item.id;
      if (rid && !seen.has(rid)) {
        seen.add(rid);
        ids.push(rid);
      }
    }
    return ids;
  }, [collection]);

  const runLiveScan = useCallback(
    async (forceRescan = false) => {
      const activeToken = apiToken.trim();
      if (!activeToken || scanRunningRef.current) return;

      const currentCache = forceRescan ? {} : loadCachedPrices();
      if (forceRescan) {
        setLivePrices({});
        saveCachedPrices({});
      }

      const pendingIds = uniqueReleaseIds.filter((rid) => !currentCache[rid]);
      if (pendingIds.length === 0) {
        setScanProgress({ done: uniqueReleaseIds.length, total: uniqueReleaseIds.length });
        return;
      }

      const controller = new AbortController();
      scanAbortControllerRef.current = controller;
      scanRunningRef.current = true;
      setScanPaused(false);
      setIsScanning(true);

      const alreadyDone = uniqueReleaseIds.length - pendingIds.length;
      setScanProgress({ done: alreadyDone, total: uniqueReleaseIds.length });

      let completedCount = alreadyDone;

      for (const rid of pendingIds) {
        if (controller.signal.aborted) break;

        try {
          const suggestion = await fetchReleasePriceSuggestions(
            rid,
            activeToken,
            controller.signal
          );
          if (controller.signal.aborted) break;

          const entry: PriceSuggestions = suggestion ?? {
            min: 0,
            median: 0,
            max: 0,
            currency: 'USD',
            fetchedAt: Date.now(),
          };

          setLivePrices((prev) => {
            const next = { ...prev, [rid]: entry };
            saveCachedPrices(next);
            return next;
          });
        } catch (err: any) {
          if (controller.signal.aborted) break;
          if (err?.message?.includes('unauthorized') || err?.message?.includes('Invalid')) {
            showToast('Discogs API token was rejected. Please verify your token.');
            break;
          }
        }

        completedCount++;
        if (!controller.signal.aborted) {
          setScanProgress({ done: completedCount, total: uniqueReleaseIds.length });
        }

        // Respect Discogs authenticated limit (~60 requests/min), cancelling wait immediately on abort
        if (!controller.signal.aborted && completedCount < uniqueReleaseIds.length) {
          await new Promise<void>((resolve) => {
            const onAbort = () => {
              clearTimeout(timer);
              resolve();
            };
            const timer = setTimeout(() => {
              controller.signal.removeEventListener('abort', onAbort);
              resolve();
            }, 1050);
            controller.signal.addEventListener('abort', onAbort, { once: true });
          });
        }
      }

      scanRunningRef.current = false;
      setIsScanning(false);
    },
    [apiToken, uniqueReleaseIds, showToast]
  );

  // Automatically start background scanning of unscanned releases when a token is connected
  useEffect(() => {
    const user =
      propUsername ||
      (typeof window !== 'undefined' ? localStorage.getItem('discogs_username') || '' : '');

    if (
      apiToken &&
      user &&
      user !== 'Demo Collector' &&
      uniqueReleaseIds.length > 0 &&
      !scanPaused &&
      !scanRunningRef.current
    ) {
      const hasUnscanned = uniqueReleaseIds.some((rid) => !livePricesRef.current[rid]);
      if (hasUnscanned) {
        runLiveScan(false);
      }
    }

    return () => {
      scanAbortControllerRef.current?.abort();
      scanRunningRef.current = false;
    };
  }, [apiToken, uniqueReleaseIds, propUsername, scanPaused, runLiveScan]);

  const handleSaveToken = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanToken = tokenInput.trim();
    if (!cleanToken) return;

    triggerHaptic('medium');
    setApiToken(cleanToken);
    localStorage.setItem('discogs_token', cleanToken);
    if (onUpdateToken) onUpdateToken(cleanToken);

    setShowTokenModal(false);
    setScanPaused(false);
    showToast('✓ Discogs Token connected! Scanning your real marketplace record values...');

    const user = propUsername || localStorage.getItem('discogs_username') || '';
    if (user && user !== 'Demo Collector') {
      loadRealCollectionValue(user, cleanToken);
    }
  };

  const handleRemoveToken = () => {
    triggerHaptic('light');
    scanAbortControllerRef.current?.abort();
    scanRunningRef.current = false;
    setIsScanning(false);
    setApiToken('');
    setTokenInput('');
    localStorage.removeItem('discogs_token');
    if (onUpdateToken) onUpdateToken('');
    setRealCollectionValue(null);
    setConfirmRemoveToken(false);
    setShowTokenModal(false);
    showToast('API Token removed.');
  };

  const toggleCurrency = () => {
    triggerHaptic('selection');
    const newCurrency = currency === 'USD' ? 'GBP' : 'USD';
    setCurrency(newCurrency);
    localStorage.setItem('vinyl_currency', newCurrency);
  };

  const formatConverted = useCallback(
    (amount: number, fromCurrency = 'USD') => {
      const converted = convertCurrency(amount, fromCurrency, currency);
      return new Intl.NumberFormat(currency === 'USD' ? 'en-US' : 'en-GB', {
        style: 'currency',
        currency,
        maximumFractionDigits: 0,
      }).format(converted);
    },
    [currency]
  );

  // Build sorted records using REAL Discogs live prices first (converted to active currency),
  // falling back to placeholder estimates only when unscanned.
  const {
    totalMin,
    totalValue,
    totalMax,
    liveCount,
    sortedRecords,
  } = useMemo(() => {
    let minSum = 0;
    let avgSum = 0;
    let maxSum = 0;
    let verifiedCount = 0;

    const enriched = collection.map((item) => {
      const rid = item.releaseId || item.id;
      const live = livePrices[rid];
      const hasLiveValue = Boolean(live && (live.median > 0 || live.max > 0 || live.min > 0));
      const est = getEstimateData(item);

      const minVal = hasLiveValue ? convertCurrency(live!.min, live!.currency, currency) : est.min;
      const avgVal = hasLiveValue
        ? convertCurrency(live!.median, live!.currency, currency)
        : est.median;
      const maxVal = hasLiveValue ? convertCurrency(live!.max, live!.currency, currency) : est.max;

      if (hasLiveValue) verifiedCount++;

      minSum += minVal;
      avgSum += avgVal;
      maxSum += maxVal;

      return {
        ...item,
        releaseKey: rid,
        hasLiveValue,
        isCheckedNoData: Boolean(live && !hasLiveValue),
        liveData: hasLiveValue ? live : undefined,
        displayPricing: {
          min: minVal,
          median: avgVal,
          max: maxVal,
        },
        estimate: est,
      };
    });

    const filtered = searchQuery.trim()
      ? enriched.filter((r) => {
          const q = searchQuery.toLowerCase().trim();
          return (
            r.title.toLowerCase().includes(q) ||
            r.artist.toLowerCase().includes(q) ||
            (r.format && r.format.toLowerCase().includes(q))
          );
        })
      : enriched;

    // Live-priced records always rank above unscanned placeholders so real high-value LPs
    // bubble straight to the top as they scan.
    const sorted = filtered.sort((a, b) => {
      if (a.hasLiveValue !== b.hasLiveValue) {
        return a.hasLiveValue ? -1 : 1;
      }
      return b.displayPricing[sortMetric] - a.displayPricing[sortMetric];
    });

    return {
      totalMin: minSum,
      totalValue: avgSum,
      totalMax: maxSum,
      liveCount: verifiedCount,
      sortedRecords: sorted,
    };
  }, [collection, livePrices, currency, sortMetric, searchQuery]);

  const handleRefreshValuation = async () => {
    triggerHaptic('medium');
    setIsRefreshing(true);
    const user = propUsername || localStorage.getItem('discogs_username') || '';

    if (apiToken && user && user !== 'Demo Collector') {
      await loadRealCollectionValue(user, apiToken);
      setIsRefreshing(false);
      setScanPaused(false);
      if (!isScanning) {
        runLiveScan(true);
      }
      showToast('✓ Official Discogs portfolio refreshed & rescanning release prices...');
    } else {
      setTimeout(() => {
        setIsRefreshing(false);
        showToast('Add a Discogs Token below to fetch live Discogs prices for every record.');
      }, 300);
    }
  };

  const handleFetchLivePrice = async (
    e: React.MouseEvent,
    releaseId: number,
    albumTitle: string
  ) => {
    e.stopPropagation();
    if (!apiToken) {
      triggerHaptic('light');
      setShowTokenModal(true);
      return;
    }

    setLoadingPrices((prev) => ({ ...prev, [releaseId]: true }));
    triggerHaptic('light');

    try {
      const suggestions = await fetchReleasePriceSuggestions(releaseId, apiToken);
      if (suggestions) {
        setLivePrices((prev) => {
          const next = { ...prev, [releaseId]: suggestions };
          saveCachedPrices(next);
          return next;
        });
        showToast(`✓ Updated live Discogs price for "${albumTitle}"!`);
      } else {
        showToast(`No recent marketplace sales or listings found on Discogs for "${albumTitle}".`);
      }
    } catch (err: any) {
      showToast(err?.message || `Could not fetch live Discogs price for "${albumTitle}".`);
    } finally {
      setLoadingPrices((prev) => ({ ...prev, [releaseId]: false }));
    }
  };

  const toggleExpand = (id: number) => {
    triggerHaptic('light');
    setExpandedId(expandedId === id ? null : id);
  };

  const formatDisplayAmount = (amount: number) => {
    return new Intl.NumberFormat(currency === 'USD' ? 'en-US' : 'en-GB', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  };

  const headerMin = realCollectionValue
    ? convertCurrency(realCollectionValue.min, realCollectionValue.currency, currency)
    : totalMin;
  const headerMedian = realCollectionValue
    ? convertCurrency(realCollectionValue.median, realCollectionValue.currency, currency)
    : totalValue;
  const headerMax = realCollectionValue
    ? convertCurrency(realCollectionValue.max, realCollectionValue.currency, currency)
    : totalMax;

  const visibleRecords = showAllAssets ? sortedRecords : sortedRecords.slice(0, 25);

  return (
    <div className="p-4 pb-24 h-full flex flex-col animate-fade-in space-y-4">
      {/* Toast Notification Banner */}
      {statusToast && (
        <div className="bg-gradient-to-r from-purple-950 via-primary-900 to-purple-950 border border-purple-500/60 text-purple-100 text-xs font-bold px-4 py-3 rounded-2xl shadow-2xl flex items-center justify-between gap-3 animate-fade-in sticky top-2 z-30">
          <div className="flex items-center gap-2.5">
            <div className="w-5 h-5 rounded-full bg-green-500/20 border border-green-500/50 flex items-center justify-center flex-shrink-0">
              <Check className="w-3 h-3 text-green-400" />
            </div>
            <span>{statusToast}</span>
          </div>
          <button
            onClick={() => setStatusToast(null)}
            className="text-purple-400 hover:text-white p-1 rounded-lg"
            aria-label="Close notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header Card */}
      <div className="bg-gradient-to-br from-primary-900 via-primary-900 to-primary-950 p-5 rounded-3xl border border-primary-800 shadow-xl relative overflow-hidden group">
        <div className="relative z-10 flex flex-col gap-4">
          <div className="w-full flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <span className="text-primary-400 text-[10px] font-black uppercase tracking-widest">
                  {realCollectionValue ? 'Official Discogs Value' : 'Portfolio Valuation'}
                </span>
                {liveCount > 0 ? (
                  <span className="text-[9px] font-black uppercase tracking-widest bg-green-950/40 text-green-300 border border-green-700/50 px-2 py-0.5 rounded-full flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-green-400"></span>
                    {liveCount}/{collection.length} Live
                  </span>
                ) : (
                  <span className="text-[9px] font-black uppercase tracking-widest bg-amber-950/40 text-amber-300 border border-amber-700/50 px-2 py-0.5 rounded-full">
                    {apiToken ? 'Needs Scan' : 'Estimated Only'}
                  </span>
                )}
              </div>
              <p className="text-primary-400 text-xs font-semibold">
                Across all {collection.length} {collection.length === 1 ? 'record' : 'records'}
              </p>
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                onClick={toggleCurrency}
                className="bg-primary-800 hover:bg-primary-700 text-primary-300 text-[10px] font-black uppercase tracking-widest px-3 py-1.5 rounded-lg border border-primary-700 transition-colors shadow-sm"
                title="Toggle Currency"
              >
                {currency}
              </button>
              <button
                onClick={handleRefreshValuation}
                disabled={isRefreshing}
                className="bg-primary-950/80 hover:bg-primary-800 text-primary-400 hover:text-purple-300 border border-primary-700/70 text-[9px] font-black uppercase tracking-widest px-2.5 py-1.5 rounded-lg transition-colors flex items-center gap-1.5"
                title="Refresh official Discogs values and rescan records"
              >
                <RefreshCw className={`w-3 h-3 ${isRefreshing || isScanning ? 'animate-spin' : ''}`} />
                <span>{isRefreshing ? 'Checking...' : 'Rescan'}</span>
              </button>
            </div>
          </div>

          {/* Min / Average / Max Grid */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="bg-primary-950/75 border border-primary-800/80 rounded-2xl p-3 text-center">
              <p className="text-[9px] font-black uppercase tracking-widest text-primary-400 mb-1">Min</p>
              <p className="text-lg font-black text-primary-200 tracking-tight tabular-nums">
                {isLoadingRealValue ? '...' : formatDisplayAmount(headerMin)}
              </p>
            </div>
            <div className="bg-primary-800/40 border border-purple-500/40 rounded-2xl p-3 text-center shadow-inner">
              <p className="text-[9px] font-black uppercase tracking-widest text-purple-300 mb-1">Average</p>
              <p className="text-xl font-black text-white tracking-tight tabular-nums">
                {isLoadingRealValue ? '...' : formatDisplayAmount(headerMedian)}
              </p>
            </div>
            <div className="bg-primary-950/75 border border-primary-800/80 rounded-2xl p-3 text-center">
              <p className="text-[9px] font-black uppercase tracking-widest text-primary-400 mb-1">Max</p>
              <p className="text-lg font-black text-primary-200 tracking-tight tabular-nums">
                {isLoadingRealValue ? '...' : formatDisplayAmount(headerMax)}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Live Marketplace API Token Section / Scan Progress */}
      {!apiToken ? (
        <div className="bg-gradient-to-br from-primary-900/90 to-primary-950 border border-purple-500/40 rounded-3xl p-5 shadow-xl space-y-3.5 relative overflow-hidden">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-purple-500/20 border border-purple-500/40 flex items-center justify-center text-purple-400 flex-shrink-0">
                <Key className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-white font-black text-sm tracking-tight">Connect Discogs Token for Real Values</h4>
                <p className="text-[10px] text-purple-300/80 font-bold uppercase tracking-wider">
                  Required for Live Record Pricing
                </p>
              </div>
            </div>
            <a
              href="https://www.discogs.com/settings/developers"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[10px] font-black uppercase tracking-widest text-purple-400 hover:text-purple-300 underline underline-offset-2 flex items-center gap-1 flex-shrink-0 bg-purple-950/40 px-2.5 py-1 rounded-lg border border-purple-500/30"
            >
              <span>Get Token</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          </div>

          <p className="text-primary-300 text-[11px] leading-relaxed">
            Without a token, Discogs blocks live marketplace prices so records below only show placeholder estimates. Paste your free Discogs User Token to scan and rank your actual rare &amp; high-value records:
          </p>

          <form onSubmit={handleSaveToken} className="flex gap-2">
            <div className="relative flex-1">
              <input
                type={showPassword ? 'text' : 'password'}
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Paste Discogs Personal Access Token here..."
                className="w-full bg-primary-950 border border-primary-700 rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-primary-600 focus:outline-none focus:border-purple-400 font-mono pr-16"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[9px] font-black uppercase tracking-wider text-primary-400 hover:text-primary-200"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            <button
              type="submit"
              disabled={!tokenInput.trim()}
              className="bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white font-black text-xs uppercase tracking-widest px-4 py-2.5 rounded-xl transition-all shadow-md active:scale-95 flex-shrink-0"
            >
              Connect
            </button>
          </form>
        </div>
      ) : (
        <div className="bg-primary-900/60 border border-green-800/40 rounded-2xl p-3.5 space-y-2.5 shadow-md">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-2 h-2 rounded-full bg-green-400 animate-pulse flex-shrink-0"></span>
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-widest text-green-400">
                  {isScanning
                    ? `Scanning Live Prices (${scanProgress.done}/${scanProgress.total})`
                    : 'Live Discogs API Connected'}
                </p>
                <p className="text-[11px] text-primary-300 truncate">
                  {liveCount} of {collection.length} records verified with live Discogs market data
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              {isScanning ? (
                <button
                  onClick={() => {
                    scanAbortControllerRef.current?.abort();
                    scanRunningRef.current = false;
                    setScanPaused(true);
                  }}
                  className="text-[9px] font-black uppercase tracking-widest text-amber-300 bg-amber-950/40 hover:bg-amber-900/50 px-2.5 py-1.5 rounded-lg border border-amber-700/40 flex items-center gap-1"
                >
                  <Pause className="w-2.5 h-2.5" />
                  Pause
                </button>
              ) : (
                uniqueReleaseIds.some((rid) => !livePrices[rid]) && (
                  <button
                    onClick={() => {
                      setScanPaused(false);
                      runLiveScan(false);
                    }}
                    className="text-[9px] font-black uppercase tracking-widest text-purple-200 bg-purple-600 hover:bg-purple-500 px-2.5 py-1.5 rounded-lg flex items-center gap-1"
                  >
                    <Play className="w-2.5 h-2.5" />
                    Scan Remaining
                  </button>
                )
              )}
              <button
                onClick={() => {
                  triggerHaptic('light');
                  setConfirmRemoveToken(false);
                  setShowTokenModal(true);
                  setTokenInput(apiToken);
                }}
                className="text-[9px] font-black uppercase tracking-widest text-primary-300 hover:text-white bg-primary-800 px-2.5 py-1.5 rounded-lg border border-primary-700 transition-colors"
              >
                Token
              </button>
              {confirmRemoveToken ? (
                <div className="flex items-center gap-1">
                  <button
                    onClick={handleRemoveToken}
                    className="text-[9px] font-black uppercase tracking-widest text-white bg-red-600 hover:bg-red-500 px-2 py-1.5 rounded-lg"
                  >
                    Confirm
                  </button>
                  <button
                    onClick={() => setConfirmRemoveToken(false)}
                    className="text-[9px] font-black uppercase tracking-widest text-primary-300 bg-primary-800 px-2 py-1.5 rounded-lg border border-primary-700"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => {
                    triggerHaptic('light');
                    setConfirmRemoveToken(true);
                  }}
                  className="text-[9px] font-black uppercase tracking-widest text-red-400 hover:text-red-300 bg-red-950/30 px-2 py-1.5 rounded-lg border border-red-900/30 transition-colors"
                >
                  Remove
                </button>
              )}
            </div>
          </div>

          {isScanning && scanProgress.total > 0 && (
            <div className="w-full h-1.5 bg-primary-950 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-purple-500 to-green-400 transition-all duration-300"
                style={{ width: `${Math.round((scanProgress.done / scanProgress.total) * 100)}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* List Section */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1 gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-black text-white uppercase tracking-tighter">Top Assets</h3>
            <span className="text-[10px] text-primary-500 font-bold">
              ({sortedRecords.length} {searchQuery ? 'Matching' : 'Records'})
            </span>
          </div>

          <div className="flex items-center gap-1 bg-primary-900/80 border border-primary-800 rounded-xl p-1">
            {(
              [
                { id: 'median', label: 'Avg' },
                { id: 'max', label: 'Max' },
                { id: 'min', label: 'Min' },
              ] as { id: SortMetric; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  setSortMetric(opt.id);
                }}
                className={`px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider transition-colors ${
                  sortMetric === opt.id
                    ? 'bg-primary-600 text-white'
                    : 'text-primary-400 hover:text-primary-200'
                }`}
              >
                Rank: {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Filter specific record to check its live Discogs valuation */}
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-primary-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search any record or artist to check its value..."
            className="w-full bg-primary-900 border border-primary-800 text-white text-xs rounded-xl pl-9 pr-8 py-2.5 focus:outline-none focus:border-purple-400 placeholder-primary-600"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-primary-500 hover:text-white p-1"
              aria-label="Clear filter"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="space-y-3">
          {visibleRecords.map((record, index) => {
            const isExpanded = expandedId === record.id;
            const isLoading = loadingPrices[record.releaseKey];

            return (
              <div
                key={record.id}
                onClick={() => toggleExpand(record.id)}
                className={`bg-primary-900 border rounded-2xl overflow-hidden transition-all duration-300 ${
                  isExpanded
                    ? 'border-primary-500/50 bg-primary-900 shadow-lg shadow-primary-900/10'
                    : 'border-primary-800 hover:border-primary-700'
                }`}
              >
                <div className="p-3.5 space-y-2.5 cursor-pointer">
                  <div className="flex items-center gap-3">
                    <div className="text-primary-500 font-black text-xs w-5 text-center flex-shrink-0 tabular-nums">
                      #{index + 1}
                    </div>
                    <div className="h-11 w-11 rounded-lg bg-primary-950 border border-primary-800 overflow-hidden flex-shrink-0 flex items-center justify-center">
                      {record.coverImage && !failedImages[record.id] ? (
                        <img
                          src={record.coverImage}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedImages((prev) => ({ ...prev, [record.id]: true }))
                          }
                          className="w-full h-full object-cover"
                          alt={record.title}
                          loading="lazy"
                        />
                      ) : (
                        <Disc3 className="w-5 h-5 text-primary-600" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h4 className="text-primary-100 font-bold text-sm truncate">{record.title}</h4>
                      <p className="text-primary-500 text-xs truncate">
                        {record.artist} {record.year > 0 ? `· ${record.year}` : ''}
                      </p>
                    </div>
                    <span
                      className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md flex-shrink-0 ${
                        record.hasLiveValue
                          ? 'bg-green-950/50 text-green-300 border border-green-700/40'
                          : record.isCheckedNoData
                          ? 'bg-primary-950 text-primary-500 border border-primary-800'
                          : 'bg-amber-950/30 text-amber-300/80 border border-amber-700/30'
                      }`}
                    >
                      {record.hasLiveValue
                        ? record.liveData?.source === 'listing'
                          ? 'Listing'
                          : 'Live'
                        : record.isCheckedNoData
                        ? 'No Sales'
                        : apiToken
                        ? 'Pending'
                        : 'Est.'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <div className="bg-primary-950/70 border border-primary-800/70 rounded-xl px-2 py-1.5 text-center">
                      <p className="text-[8px] font-black uppercase tracking-widest text-primary-500">Min</p>
                      <p className="text-xs font-bold text-primary-300 tabular-nums">
                        {formatDisplayAmount(record.displayPricing.min)}
                      </p>
                    </div>
                    <div className="bg-primary-800/35 border border-purple-500/30 rounded-xl px-2 py-1.5 text-center">
                      <p className="text-[8px] font-black uppercase tracking-widest text-purple-300">Average</p>
                      <p className="text-xs font-black text-white tabular-nums">
                        {formatDisplayAmount(record.displayPricing.median)}
                      </p>
                    </div>
                    <div className="bg-primary-950/70 border border-primary-800/70 rounded-xl px-2 py-1.5 text-center">
                      <p className="text-[8px] font-black uppercase tracking-widest text-primary-500">Max</p>
                      <p className="text-xs font-bold text-primary-300 tabular-nums">
                        {formatDisplayAmount(record.displayPricing.max)}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Expanded Details */}
                {isExpanded && (
                  <div className="px-4 pb-4 pt-0 animate-fade-in">
                    <div className="h-px w-full bg-primary-800 mb-3"></div>

                    <div className="flex justify-between items-center gap-2 flex-wrap">
                      <div className="space-y-0.5">
                        <p className="text-[9px] text-primary-400 font-black uppercase tracking-widest">
                          {record.hasLiveValue
                            ? `Live Discogs ${record.liveData?.source === 'listing' ? 'Lowest Listing' : 'Price Guide'} (${record.liveData?.currency})`
                            : 'Placeholder Estimate (Needs Live Scan)'}
                        </p>
                        <p className="text-xs text-primary-300 font-semibold tabular-nums">
                          Min{' '}
                          {record.hasLiveValue && record.liveData
                            ? formatConverted(record.liveData.min, record.liveData.currency)
                            : formatDisplayAmount(record.displayPricing.min)}{' '}
                          · Avg{' '}
                          {record.hasLiveValue && record.liveData
                            ? formatConverted(record.liveData.median, record.liveData.currency)
                            : formatDisplayAmount(record.displayPricing.median)}{' '}
                          · Max{' '}
                          {record.hasLiveValue && record.liveData
                            ? formatConverted(record.liveData.max, record.liveData.currency)
                            : formatDisplayAmount(record.displayPricing.max)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {record.releaseKey > 0 && (
                          <a
                            href={`https://www.discogs.com/release/${record.releaseKey}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="bg-primary-950 hover:bg-primary-800 text-primary-300 border border-primary-700 px-2.5 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-widest flex items-center gap-1"
                          >
                            <span>Discogs</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        )}
                        {apiToken ? (
                          <button
                            onClick={(e) =>
                              handleFetchLivePrice(e, record.releaseKey, record.title)
                            }
                            disabled={isLoading}
                            className="bg-primary-600/20 hover:bg-primary-600/30 text-purple-200 border border-purple-500/40 px-3 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-widest disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5 flex-shrink-0"
                          >
                            <RefreshCw className={`w-2.5 h-2.5 ${isLoading ? 'animate-spin' : ''}`} />
                            {isLoading ? 'Checking...' : record.hasLiveValue ? 'Refresh' : 'Check Live'}
                          </button>
                        ) : (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              triggerHaptic('light');
                              setShowTokenModal(true);
                            }}
                            className="text-[9px] text-purple-400 hover:text-purple-300 font-bold uppercase tracking-wider underline underline-offset-2 flex items-center gap-1 flex-shrink-0"
                          >
                            <Key className="w-2.5 h-2.5" />
                            Live Price Token
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {sortedRecords.length > 25 && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setShowAllAssets((prev) => !prev);
              }}
              className="w-full py-3 rounded-2xl bg-primary-900 hover:bg-primary-800 border border-primary-800 text-xs font-black uppercase tracking-widest text-primary-300 transition-colors"
            >
              {showAllAssets
                ? 'Show Top 25 Only'
                : `Show All ${sortedRecords.length} Records`}
            </button>
          )}

          {sortedRecords.length === 0 && (
            <div className="text-center py-10 text-primary-500 text-xs">
              {searchQuery ? `No records matching "${searchQuery}".` : 'No records found to value.'}
            </div>
          )}
        </div>
      </div>

      {/* Dedicated Token Modal Dialog */}
      {showTokenModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-primary-900 border border-purple-500/50 rounded-3xl p-6 w-full max-w-sm shadow-2xl relative space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-purple-500/20 border border-purple-500/40 flex items-center justify-center text-purple-400">
                  <Key className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-white font-black text-base">Discogs API Token</h3>
                  <p className="text-primary-400 text-[10px] font-bold uppercase tracking-wider">
                    {apiToken ? 'Token Configured' : 'Live Valuation Access'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowTokenModal(false)}
                className="text-primary-500 hover:text-white p-1 rounded-xl transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-primary-950/60 border border-primary-800 rounded-2xl p-3.5 text-xs text-primary-300 space-y-1.5 leading-relaxed">
              <p className="text-[11px] text-primary-300">
                Connecting your free Discogs User Token lets Vinyl Companion scan real marketplace price guides and lowest listings for every release in your collection, so your genuinely rarest records rank at the top.
              </p>
            </div>

            <form onSubmit={handleSaveToken} className="space-y-3.5">
              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-primary-400 ml-1">
                  Discogs Personal Access Token
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder="Paste Discogs user token here"
                    className="w-full bg-primary-950 border border-primary-700 rounded-xl px-3.5 py-3 text-xs text-white placeholder-primary-600 focus:outline-none focus:border-purple-400 font-mono pr-20"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-black uppercase tracking-wider text-primary-400 hover:text-primary-200"
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] pt-1">
                <a
                  href="https://www.discogs.com/settings/developers"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-purple-400 hover:text-purple-300 underline underline-offset-4 flex items-center gap-1 font-bold"
                >
                  <span>Get Token on Discogs</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <div className="flex gap-2 pt-2">
                {apiToken &&
                  (confirmRemoveToken ? (
                    <button
                      type="button"
                      onClick={handleRemoveToken}
                      className="bg-red-600 hover:bg-red-500 text-white text-xs font-black uppercase tracking-wider px-3.5 py-3 rounded-xl transition-colors"
                    >
                      Confirm Remove
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        setConfirmRemoveToken(true);
                      }}
                      className="bg-primary-950 hover:bg-red-950/40 text-red-400 border border-red-900/40 text-xs font-black uppercase tracking-wider px-3.5 py-3 rounded-xl transition-colors"
                    >
                      Remove
                    </button>
                  ))}
                <button
                  type="submit"
                  disabled={!tokenInput.trim()}
                  className="flex-1 bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white font-black text-xs uppercase tracking-widest py-3 rounded-xl transition-all shadow-md active:scale-95"
                >
                  {apiToken ? 'Save Changes' : 'Connect Token'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
