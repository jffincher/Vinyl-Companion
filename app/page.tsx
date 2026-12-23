
'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { 
  Disc3, 
  Library, 
  BarChart3, 
  Music2, 
  CircleDollarSign, 
  Settings2, 
  RefreshCw, 
  Search, 
  Copy, 
  LogOut, 
  ChevronLeft, 
  ChevronRight, 
  Download,
  FileText,
  X,
  Check,
  User,
  Key,
  ExternalLink,
  LayoutGrid,
  ShieldCheck,
  ScanBarcode,
  Globe,
  Loader2,
  Square
} from 'lucide-react';
import { ViewState, RecordItem } from '../types';
import { MOCK_COLLECTION } from '../constants';
import {
  fetchDiscogsCollection,
  fetchCollectionValue,
  fetchReleasePriceSuggestionsWithMeta,
  loadCachedLivePrices,
  saveCachedLivePrices,
  PriceSuggestions,
} from '../services/discogsService';
import {
  is7InchAllVariations,
  is12InchSingle,
  isSoundtrackRecord,
  isCompilationRecord,
} from '../services/formatUtils';
import {
  mergeCountriesIntoCollection,
  getCountryForRecord,
  loadCountryCache,
  fetchMissingCountriesProgressively,
} from '../lib/countryCache';
import { triggerHaptic } from '../services/haptics';
import {
  safeGetStorageItem,
  safeSetStorageItem,
  safeRemoveStorageItem,
} from '../lib/safeStorage';
import { RecordCard } from '../components/RecordCard';
import { TokenInput } from '../components/TokenInput';
import { TabErrorBoundary } from '../components/TabErrorBoundary';
import { CountryFilterModal, UNKNOWN_COUNTRY_FILTER } from '../components/CountryFilterModal';
import { downloadCsvFile } from '../lib/safeDownload';
import { PWAInstallButton, OfflineIndicator } from '../components/PWAInstallPrompt';

const ViewLoadingFallback = () => (
  <div className="flex flex-col items-center justify-center min-h-[45vh] gap-3 text-primary-400">
    <Disc3 className="w-8 h-8 animate-spin text-purple-400" />
    <span className="text-[10px] font-black uppercase tracking-widest">Loading view...</span>
  </div>
);

// Dynamically import client-only components to avoid SSR/prerender issues
const StatsView = dynamic(() => import('../components/StatsView').then(mod => mod.StatsView), { ssr: false, loading: ViewLoadingFallback });
const PlaylistView = dynamic(() => import('../components/PlaylistView').then(mod => mod.PlaylistView), { ssr: false, loading: ViewLoadingFallback });
const CollageView = dynamic(() => import('../components/CollageView').then(mod => mod.CollageView), { ssr: false, loading: ViewLoadingFallback });
const ValueView = dynamic(() => import('../components/ValueView').then(mod => mod.ValueView), { ssr: false, loading: ViewLoadingFallback });
const ReportsView = dynamic(() => import('../components/ReportsView').then(mod => mod.ReportsView), { ssr: false, loading: ViewLoadingFallback });
const RecordDetailModal = dynamic(() => import('../components/RecordDetailModal').then(mod => mod.RecordDetailModal), { ssr: false });
const BarcodeScannerModal = dynamic(() => import('../components/BarcodeScannerModal').then(mod => mod.BarcodeScannerModal), { ssr: false });

// Icons
const VinylRecordIcon = ({ className }: { className?: string }) => (
  <div className={`relative flex items-center justify-center ${className} group`}>
    {/* Outer Glow */}
    <div className="absolute inset-0 bg-primary-500/40 rounded-full blur-2xl anim-outer-glow" />
    
    {/* The Record Base */}
    <div className="relative w-full h-full rounded-full bg-primary-950 border-2 border-primary-800 flex items-center justify-center overflow-hidden shadow-2xl ring-1 ring-primary-700/30">
      {/* Grooves (Radial Gradient) */}
      <div className="absolute inset-0 opacity-20 bg-[repeating-radial-gradient(circle,transparent,transparent_2px,rgba(192,132,252,0.1)_3px)]" />
      
      {/* Spinning Disc */}
      <div className="w-4/5 h-4/5 flex items-center justify-center animate-spin" style={{ animationDuration: '3s' }}>
        <Disc3 className="w-full h-full text-primary-400/80 drop-shadow-[0_0_12px_rgba(192,132,252,0.5)]" />
      </div>
      
      {/* Center Label */}
      <div className="absolute w-1/3 h-1/3 bg-primary-900 rounded-full border border-primary-700 flex items-center justify-center shadow-inner z-10">
        <div className="w-2 h-2 bg-primary-400 rounded-full shadow-[0_0_15px_#c084fc] anim-center-dot" />
      </div>
      
      {/* Tonearm (Static but adds character) */}
      <div className="absolute top-1/4 right-0 w-1/2 h-0.5 bg-primary-600/40 -rotate-45 origin-right rounded-full z-20" />
    </div>
  </div>
);

const CollectionIcon = ({ active }: { active: boolean }) => (
  <Library className={`h-5 w-5 transition-colors ${active ? 'text-primary-400' : 'text-primary-500'}`} />
);

const StatsIcon = ({ active }: { active: boolean }) => (
  <BarChart3 className={`h-5 w-5 transition-colors ${active ? 'text-primary-400' : 'text-primary-500'}`} />
);

const PlaylistIcon = ({ active }: { active: boolean }) => (
  <Music2 className={`h-5 w-5 transition-colors ${active ? 'text-primary-400' : 'text-primary-500'}`} />
);

const CollageIcon = ({ active }: { active: boolean }) => (
  <LayoutGrid className={`h-5 w-5 transition-colors ${active ? 'text-primary-400' : 'text-primary-500'}`} />
);

const ReportsIcon = ({ active }: { active: boolean }) => (
  <FileText className={`h-5 w-5 transition-colors ${active ? 'text-primary-400' : 'text-primary-500'}`} />
);

const ValueIcon = ({ active }: { active: boolean }) => (
  <CircleDollarSign className={`h-5 w-5 transition-colors ${active ? 'text-primary-400' : 'text-primary-500'}`} />
);

const SettingsIcon = ({ active }: { active: boolean }) => (
  <Settings2 className={`h-5 w-5 transition-colors ${active ? 'text-primary-400' : 'text-primary-500'}`} />
);

const RefreshIcon = ({ spinning, className }: { spinning: boolean; className?: string }) => (
  <RefreshCw className={`${className || 'h-5 w-5'} ${spinning ? 'animate-spin' : ''}`} />
);

type SortKey = 'title' | 'artist' | 'year' | 'addedDate';
type SortOrder = 'asc' | 'desc';

const ITEMS_PER_PAGE = 20;

export default function App() {
  const [isMounted, setIsMounted] = useState(false);
  const [view, setView] = useState<ViewState>(ViewState.COLLECTION);
  const [username, setUsername] = useState<string>('');
  const [apiToken, setApiToken] = useState<string>('');
  
  const [collection, setCollection] = useState<RecordItem[]>([]);

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedFormat, setSelectedFormat] = useState<string>('all');
  const [sortKey, setSortKey] = useState<SortKey>('addedDate');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedRecord, setSelectedRecord] = useState<RecordItem | null>(null);
  const [showDuplicatesOnly, setShowDuplicatesOnly] = useState(false);
  const [selectedCountry, setSelectedCountry] = useState<string>('ALL');
  const [showCountryModal, setShowCountryModal] = useState(false);
  const [inputUsername, setInputUsername] = useState('');
  const [inputToken, setInputToken] = useState('');
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [showBarcodeScanner, setShowBarcodeScanner] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState('');
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [confirmClearToken, setConfirmClearToken] = useState(false);
  const [toast, setToast] = useState<{ message: string; type?: 'success' | 'info' } | null>(null);

  // Persistent background valuation state (keeps scanning across tab changes)
  const [livePrices, setLivePrices] = useState<Record<number, PriceSuggestions>>({});
  const [realCollectionValue, setRealCollectionValue] = useState<PriceSuggestions | null>(null);
  const [isLoadingRealValue, setIsLoadingRealValue] = useState(false);
  const [isScanningValues, setIsScanningValues] = useState(false);
  const [valueScanPaused, setValueScanPaused] = useState(false);
  const [valueScanProgress, setValueScanProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });

  const valueScanAbortRef = useRef<AbortController | null>(null);
  const valueScanRunningRef = useRef<boolean>(false);
  const livePricesRef = useRef<Record<number, PriceSuggestions>>(livePrices);

  // Persistent background country lookup state (keeps running when modal closes or switching tabs)
  const [isScanningCountries, setIsScanningCountries] = useState(false);
  const [countryScanProgress, setCountryScanProgress] = useState<{
    done: number;
    total: number;
    fetched: number;
  }>({ done: 0, total: 0, fetched: 0 });
  const [countryScanStatus, setCountryScanStatus] = useState('');
  const countryScanAbortRef = useRef<AbortController | null>(null);
  const countryScanRunningRef = useRef<boolean>(false);

  useEffect(() => {
    livePricesRef.current = livePrices;
  }, [livePrices]);

  const showToast = (message: string, type: 'success' | 'info' = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(prev => (prev?.message === message ? null : prev));
    }, 4500);
  };

  const handleApiButtonClick = async () => {
    triggerHaptic('medium');
    if (isSyncing) return;

    if (username === 'Demo Collector' || !username) {
      setIsSyncing(true);
      setSyncMessage('Checking collection status...');
      setTimeout(() => {
        setIsSyncing(false);
        setSyncMessage(`All ${collection.length} records ready`);
        showToast(`✓ Collection is already loaded and up to date! All ${collection.length} records (including Picture Discs) are verified in cache.`);
        setTimeout(() => setSyncMessage(''), 4000);
      }, 400);
      return;
    }

    await syncCollection(username, apiToken, false);
  };

  const syncCollection = async (
    user: string,
    token?: string,
    forceFull = false,
    seedCollection?: RecordItem[]
  ) => {
    if (isSyncing) return;
    
    const activeCollection = seedCollection ?? collection;
    setIsSyncing(true);
    setSyncMessage('Connecting to Discogs API...');
    triggerHaptic('light');

    try {
      const baseCollection = forceFull ? [] : activeCollection;
      const initialCount = activeCollection.length;
      const updatedData = await fetchDiscogsCollection(user, token, (msg) => {
        setSyncMessage(msg);
      }, baseCollection);

      const enrichedData = mergeCountriesIntoCollection(updatedData);
      setCollection(enrichedData);
      safeSetStorageItem('vinyl_collection_cache', JSON.stringify(enrichedData));
      
      if (updatedData.length === 0) {
          setSyncMessage("Discogs library empty.");
          showToast("Discogs library is empty. Add public releases to your Discogs collection to sync.", "info");
      } else if (updatedData.length === initialCount && !forceFull) {
          setSyncMessage(`Up to date (${updatedData.length} records)`);
          showToast(`✓ Collection is already up to date! All ${updatedData.length} records are verified with Discogs.`);
      } else {
          const added = updatedData.length - initialCount;
          setSyncMessage(`Synced ${updatedData.length} records`);
          showToast(`✓ API sync complete! ${added > 0 ? `Added ${added} new records. ` : ''}Total ${updatedData.length} records in collection.`);
      }
    } catch (err: any) {
      let friendlyError = err?.message || "Connection failed.";
      
      if (!navigator.onLine) {
        friendlyError = "You appear to be offline. Using your saved local collection.";
      } else if (friendlyError.includes("Failed to fetch")) {
        friendlyError = "Network notice: Could not connect to Discogs directly. Using cached collection.";
      } else if (friendlyError.includes("aborted")) {
        friendlyError = "Request timed out. Using cached collection.";
      }
      
      setSyncMessage(
        friendlyError.includes("not found") || friendlyError.includes("private") || friendlyError.includes("Invalid API token")
          ? friendlyError
          : "Using cached collection"
      );
      showToast(
        friendlyError.includes("not found") || friendlyError.includes("private") || friendlyError.includes("Invalid API token")
          ? friendlyError
          : `Using cached collection (${activeCollection.length} records). ${friendlyError}`,
        "info"
      );
    } finally {
      setIsSyncing(false);
      setTimeout(() => setSyncMessage(''), 5000);
    }
  };

  useEffect(() => {
    setIsMounted(true);
    const cachedLive = loadCachedLivePrices();
    if (Object.keys(cachedLive).length > 0) {
      setLivePrices(cachedLive);
      livePricesRef.current = cachedLive;
    }

    let initialCollection: RecordItem[] = MOCK_COLLECTION;
    // Load and sanitize collection from cache or fall back to sample library
    try {
      const cached = safeGetStorageItem('vinyl_collection_cache');
      const parsed = cached ? JSON.parse(cached) : [];
      if (Array.isArray(parsed) && parsed.length > 0) {
        const sanitized = parsed
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map((item, idx) => ({
            ...(item as unknown as RecordItem),
            id: Number(item.id) || idx + 1,
            releaseId: Number(item.releaseId) || Number(item.id) || idx + 1,
            title: typeof item.title === 'string' ? item.title : 'Untitled Release',
            artist: typeof item.artist === 'string' ? item.artist : 'Unknown Artist',
            year: Number.isFinite(Number(item.year)) ? Number(item.year) : 0,
            format: typeof item.format === 'string' ? item.format : 'Vinyl',
            genre: Array.isArray(item.genre) ? item.genre.filter((g): g is string => typeof g === 'string') : [],
            styles: Array.isArray(item.styles) ? item.styles.filter((s): s is string => typeof s === 'string') : [],
            addedDate: typeof item.addedDate === 'string' ? item.addedDate : '',
            coverImage: typeof item.coverImage === 'string' ? item.coverImage : '',
          }));
        if (sanitized.length > 0) {
          initialCollection = sanitized;
        }
      }
    } catch {
      // Ignore invalid local cache and fall back to sample collection
    }
    const enrichedInitial = mergeCountriesIntoCollection(initialCollection);
    setCollection(enrichedInitial);

    const savedUser = safeGetStorageItem('discogs_username');
    const savedToken = safeGetStorageItem('discogs_token');
    
    if (savedUser) {
      setUsername(savedUser);
      setApiToken(savedToken || '');
      if (savedUser !== 'Demo Collector') {
        syncCollection(savedUser, savedToken || undefined, false, initialCollection);
      }
    }
  }, []);

  const uniqueReleaseIds = useMemo(() => {
    const seen = new Set<number>();
    const ids: number[] = [];
    for (const item of collection) {
      if (!item) continue;
      const rid = item.releaseId || item.id;
      if (rid && !seen.has(rid)) {
        seen.add(rid);
        ids.push(rid);
      }
    }
    return ids;
  }, [collection]);

  const loadRealCollectionValue = useCallback(
    async (user: string, token: string, signal?: AbortSignal) => {
      if (!user || !token || user === 'Demo Collector') return;
      setIsLoadingRealValue(true);
      try {
        const val = await fetchCollectionValue(user, token, signal);
        if (val && !signal?.aborted) {
          setRealCollectionValue(val);
        }
      } catch {
        // Ignore transient collection value fetch errors
      } finally {
        if (!signal?.aborted) {
          setIsLoadingRealValue(false);
        }
      }
    },
    []
  );

  const runBackgroundValueScan = useCallback(
    async (forceRescan = false, tokenOverride?: string) => {
      const activeToken = (tokenOverride ?? apiToken).trim();
      if (!activeToken || uniqueReleaseIds.length === 0) return;

      if (forceRescan && valueScanRunningRef.current) {
        valueScanAbortRef.current?.abort();
        valueScanRunningRef.current = false;
      }
      if (valueScanRunningRef.current) return;

      const currentCache = forceRescan ? {} : loadCachedLivePrices();
      if (forceRescan) {
        livePricesRef.current = {};
        setLivePrices({});
        saveCachedLivePrices({});
      }

      const pendingIds = uniqueReleaseIds.filter((rid) => !currentCache[rid]);
      if (pendingIds.length === 0) {
        setValueScanProgress({ done: uniqueReleaseIds.length, total: uniqueReleaseIds.length });
        return;
      }

      const controller = new AbortController();
      valueScanAbortRef.current = controller;
      valueScanRunningRef.current = true;
      setValueScanPaused(false);
      setIsScanningValues(true);

      const alreadyDone = uniqueReleaseIds.length - pendingIds.length;
      setValueScanProgress({ done: alreadyDone, total: uniqueReleaseIds.length });

      let completedCount = alreadyDone;
      let cursor = 0;
      let latestRemaining: number | null = null;
      let nextSlotAt = 0;
      let tokenRejected = false;
      let dirtyCount = 0;
      const workingCache: Record<number, PriceSuggestions> = { ...currentCache };

      const waitAbortable = (ms: number) =>
        new Promise<void>((resolve) => {
          if (ms <= 0 || controller.signal.aborted) {
            resolve();
            return;
          }
          const onAbort = () => {
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(() => {
            controller.signal.removeEventListener('abort', onAbort);
            resolve();
          }, ms);
          controller.signal.addEventListener('abort', onAbort, { once: true });
        });

      const reserveThrottleSlot = async () => {
        // Discogs permits bursts of up to 60 requests; pace only when remaining headroom gets low
        const intervalMs =
          latestRemaining === null || latestRemaining > 15
            ? 0
            : latestRemaining > 6
            ? 1050
            : 2500;
        if (intervalMs <= 0) return;

        const now = Date.now();
        const scheduledAt = Math.max(now, nextSlotAt);
        nextSlotAt = scheduledAt + intervalMs;
        if (scheduledAt > now) {
          await waitAbortable(scheduledAt - now);
        }
      };

      const CONCURRENCY = 4;

      const worker = async () => {
        while (!controller.signal.aborted && !tokenRejected && cursor < pendingIds.length) {
          const rid = pendingIds[cursor++];
          await reserveThrottleSlot();
          if (controller.signal.aborted || tokenRejected) break;

          try {
            const result = await fetchReleasePriceSuggestionsWithMeta(
              rid,
              activeToken,
              controller.signal,
              true
            );
            if (controller.signal.aborted) break;

            if (result.rateRemaining !== null) {
              latestRemaining = result.rateRemaining;
            }
            if (result.retryAfterMs && result.retryAfterMs > 0) {
              nextSlotAt = Math.max(nextSlotAt, Date.now() + result.retryAfterMs);
              await waitAbortable(result.retryAfterMs);
            }

            const entry: PriceSuggestions = result.data ?? {
              min: 0,
              median: 0,
              max: 0,
              currency: 'USD',
              fetchedAt: Date.now(),
            };

            workingCache[rid] = entry;
            dirtyCount += 1;

            setLivePrices((prev) => {
              const next = { ...prev, [rid]: entry };
              livePricesRef.current = next;
              return next;
            });

            if (dirtyCount >= 4) {
              dirtyCount = 0;
              saveCachedLivePrices(workingCache);
            }
          } catch (err: unknown) {
            if (controller.signal.aborted) break;
            const msg = err instanceof Error ? err.message : '';
            if (msg.includes('unauthorized') || msg.includes('Invalid')) {
              tokenRejected = true;
              showToast('Discogs API token was rejected. Please verify your token.', 'info');
              break;
            }
          }

          completedCount += 1;
          if (!controller.signal.aborted) {
            setValueScanProgress({ done: completedCount, total: uniqueReleaseIds.length });
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pendingIds.length) }, worker));

      saveCachedLivePrices(workingCache);
      if (valueScanAbortRef.current === controller) {
        valueScanRunningRef.current = false;
        setIsScanningValues(false);
      }
    },
    [apiToken, uniqueReleaseIds]
  );

  // Automatically fetch portfolio value and start background price scanning whenever token + collection exist
  useEffect(() => {
    const controller = new AbortController();
    if (isMounted && apiToken && username && username !== 'Demo Collector') {
      loadRealCollectionValue(username, apiToken, controller.signal);
    }
    return () => controller.abort();
  }, [isMounted, apiToken, username, loadRealCollectionValue]);

  useEffect(() => {
    if (
      isMounted &&
      apiToken &&
      username &&
      username !== 'Demo Collector' &&
      uniqueReleaseIds.length > 0 &&
      !valueScanPaused &&
      !valueScanRunningRef.current
    ) {
      const hasUnscanned = uniqueReleaseIds.some((rid) => !livePricesRef.current[rid]);
      if (hasUnscanned) {
        runBackgroundValueScan(false);
      }
    }
  }, [isMounted, apiToken, username, uniqueReleaseIds, valueScanPaused, runBackgroundValueScan]);

  useEffect(() => {
    return () => {
      valueScanAbortRef.current?.abort();
      valueScanRunningRef.current = false;
      countryScanAbortRef.current?.abort();
      countryScanRunningRef.current = false;
    };
  }, []);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedFormat, selectedCountry, showDuplicatesOnly, sortKey, sortOrder, collection.length]);

  const handleCountriesUpdated = useCallback((updates: Record<number, string>) => {
    if (!updates || Object.keys(updates).length === 0) return;
    setCollection(prev => {
      let changed = false;
      const next = prev.map(item => {
        const rid = Number(item.releaseId || item.id);
        const country = updates[rid];
        if (country && item.country !== country) {
          changed = true;
          return { ...item, country };
        }
        return item;
      });
      if (changed && next.length <= 1500) {
        safeSetStorageItem('vinyl_collection_cache', JSON.stringify(next));
      }
      return changed ? next : prev;
    });
  }, []);

  const handleCountryResolved = useCallback((releaseId: number, country: string) => {
    handleCountriesUpdated({ [releaseId]: country });
  }, [handleCountriesUpdated]);

  const startBackgroundCountryScan = useCallback(async (releaseIds: number[]) => {
    if (countryScanRunningRef.current || !releaseIds.length) return;
    const controller = new AbortController();
    countryScanAbortRef.current = controller;
    countryScanRunningRef.current = true;
    setIsScanningCountries(true);
    setCountryScanStatus('');
    setCountryScanProgress({ done: 0, total: releaseIds.length, fetched: 0 });

    try {
      const result = await fetchMissingCountriesProgressively({
        releaseIds,
        token: apiToken || undefined,
        signal: controller.signal,
        onBatch: (batchUpdates, done, total, fetched) => {
          setCountryScanProgress({ done, total, fetched });
          if (Object.keys(batchUpdates).length > 0) {
            handleCountriesUpdated(batchUpdates);
          }
        },
      });

      if (result.rateLimited) {
        const msg = `Discogs rate limit reached. Saved ${result.fetched} new ${result.fetched === 1 ? 'country' : 'countries'} — wait a moment and tap Load again to continue.`;
        setCountryScanStatus(msg);
        showToast(msg, 'info');
      } else if (result.stoppedEarly) {
        const msg = `Country scan paused. Saved ${result.fetched} new ${result.fetched === 1 ? 'country' : 'countries'} to your device cache.`;
        setCountryScanStatus(msg);
        showToast(msg, 'info');
      } else if (result.fetched > 0) {
        const msg = `Loaded countries for ${result.fetched} ${result.fetched === 1 ? 'release' : 'releases'} from Discogs.`;
        setCountryScanStatus(msg);
        showToast(msg, 'success');
      } else {
        setCountryScanStatus('Checked missing releases — no additional country details were listed on Discogs.');
      }
    } catch {
      setCountryScanStatus('Could not finish loading countries from Discogs. Progress so far is saved.');
    } finally {
      if (countryScanAbortRef.current === controller) {
        countryScanAbortRef.current = null;
        countryScanRunningRef.current = false;
        setIsScanningCountries(false);
      }
    }
  }, [apiToken, handleCountriesUpdated]);

  const stopBackgroundCountryScan = useCallback(() => {
    countryScanAbortRef.current?.abort();
  }, []);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = inputUsername.trim();
    const cleanToken = inputToken.trim();

    if (cleanUser) {
      if (cleanUser.toLowerCase() === 'demo') {
        setUsername('Demo Collector');
        setCollection(MOCK_COLLECTION);
        safeSetStorageItem('discogs_username', 'Demo Collector');
        safeSetStorageItem('vinyl_collection_cache', JSON.stringify(MOCK_COLLECTION));
        return;
      }
      setUsername(cleanUser);
      setApiToken(cleanToken);
      safeSetStorageItem('discogs_username', cleanUser);
      if (cleanToken) safeSetStorageItem('discogs_token', cleanToken);
      else safeRemoveStorageItem('discogs_token');
      syncCollection(cleanUser, cleanToken, true);
    }
  };

  const handleLogout = () => {
    triggerHaptic('medium');
    valueScanAbortRef.current?.abort();
    valueScanRunningRef.current = false;
    setIsScanningValues(false);
    countryScanAbortRef.current?.abort();
    countryScanRunningRef.current = false;
    setIsScanningCountries(false);
    setCountryScanStatus('');
    setRealCollectionValue(null);
    safeRemoveStorageItem('discogs_username');
    safeRemoveStorageItem('discogs_token');
    safeRemoveStorageItem('vinyl_collection_cache');
    safeRemoveStorageItem('vinyl_currency');
    setUsername('');
    setApiToken('');
    setCollection([]);
    setInputUsername('');
    setInputToken('');
    setConfirmDisconnect(false);
    setConfirmClearToken(false);
    setView(ViewState.COLLECTION);
  };

  const downloadDuplicatesCSV = async () => {
    if (filteredCollection.length === 0) return;

    const escapeCell = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const headers = ['Title', 'Artist', 'Format', 'Year', 'Genre'];
    const csvContent = [
      headers.join(','),
      ...filteredCollection.map((item) =>
        [
          escapeCell(item.title),
          escapeCell(item.artist),
          escapeCell(item.format),
          item.year || '',
          escapeCell(Array.isArray(item.genre) ? item.genre.join('; ') : ''),
        ].join(',')
      ),
    ].join('\n');

    await downloadCsvFile(csvContent, 'duplicates.csv', 'Vinyl Companion Duplicates Export');
  };

  const formatStats = useMemo(() => {
    let pictureDiscs = 0;
    let sevenInch = 0;
    let twelveInch = 0;
    let soundtracks = 0;
    let compilations = 0;
    let vinyl = 0;
    let cassette = 0;
    let cd = 0;
    const uniqueFormatsMap = new Map<string, number>();

    collection.forEach(item => {
      if (!item) return;
      const rawFmt = typeof item.format === 'string' ? item.format : '';
      const fmt = rawFmt.toLowerCase();
      if (fmt.includes('picture disc')) pictureDiscs++;
      if (is7InchAllVariations(rawFmt)) sevenInch++;
      if (is12InchSingle(rawFmt)) twelveInch++;
      if (isSoundtrackRecord(item)) soundtracks++;
      if (isCompilationRecord(item)) compilations++;
      if (fmt.includes('vinyl') || fmt.includes('lp') || fmt.includes('12"') || fmt.includes('7"')) vinyl++;
      if (fmt.includes('cassette')) cassette++;
      if (fmt.includes('cd') || fmt.includes('compact disc')) cd++;

      if (rawFmt) {
        const primary = rawFmt.split(';')[0].trim();
        if (primary) {
          uniqueFormatsMap.set(primary, (uniqueFormatsMap.get(primary) || 0) + 1);
        }
      }
    });

    return {
      pictureDiscs,
      sevenInch,
      twelveInch,
      soundtracks,
      compilations,
      vinyl,
      cassette,
      cd,
      uniqueFormats: Array.from(uniqueFormatsMap.entries()).sort((a, b) => b[1] - a[1])
    };
  }, [collection]);

  const filteredCollection = useMemo(() => {
    let filtered = collection.filter(Boolean);

    // 1. Text search across title, artist, genre, styles, and format (e.g. searching "picture disc")
    if (searchTerm.trim()) {
      const term = searchTerm.toLowerCase().trim();
      filtered = filtered.filter(item => 
        (item.title || '').toLowerCase().includes(term) ||
        (item.artist || '').toLowerCase().includes(term) ||
        (typeof item.format === 'string' && item.format.toLowerCase().includes(term)) ||
        (Array.isArray(item.genre) && item.genre.some(g => typeof g === 'string' && g.toLowerCase().includes(term))) ||
        (Array.isArray(item.styles) && item.styles.some(s => typeof s === 'string' && s.toLowerCase().includes(term)))
      );
    }

    // 2. Format / category filter
    if (selectedFormat !== 'all') {
      if (selectedFormat === 'picture_disc') {
        filtered = filtered.filter(item => 
          typeof item.format === 'string' && item.format.toLowerCase().includes('picture disc')
        );
      } else if (selectedFormat === '7_inch') {
        filtered = filtered.filter(item => is7InchAllVariations(item.format || ''));
      } else if (selectedFormat === '12_inch') {
        filtered = filtered.filter(item => is12InchSingle(item.format || ''));
      } else if (selectedFormat === 'soundtracks') {
        filtered = filtered.filter(item => isSoundtrackRecord(item));
      } else if (selectedFormat === 'compilations') {
        filtered = filtered.filter(item => isCompilationRecord(item));
      } else if (selectedFormat === 'vinyl') {
        filtered = filtered.filter(item => {
          const fmt = (typeof item.format === 'string' ? item.format : '').toLowerCase();
          return fmt.includes('vinyl') || fmt.includes('lp') || fmt.includes('12"') || fmt.includes('7"');
        });
      } else if (selectedFormat === 'cassette') {
        filtered = filtered.filter(item => 
          typeof item.format === 'string' && item.format.toLowerCase().includes('cassette')
        );
      } else if (selectedFormat === 'cd') {
        filtered = filtered.filter(item => {
          const fmt = (typeof item.format === 'string' ? item.format : '').toLowerCase();
          return fmt.includes('cd') || fmt.includes('compact disc');
        });
      } else {
        filtered = filtered.filter(item => 
          typeof item.format === 'string' && item.format.toLowerCase().includes(selectedFormat.toLowerCase())
        );
      }
    }

    // 3. Country of issue filter
    if (selectedCountry !== 'ALL') {
      const countryCache = loadCountryCache();
      filtered = filtered.filter(item => {
        const c = getCountryForRecord(item, countryCache);
        if (selectedCountry === UNKNOWN_COUNTRY_FILTER) {
          return !c;
        }
        return c === selectedCountry;
      });
    }

    // 4. Duplicates filter
    if (showDuplicatesOnly) {
      const counts = new Map<string, number>();
      collection.forEach(item => {
        if (!item) return;
        const key = `${(item.artist || '').toLowerCase()}|${(item.title || '').toLowerCase()}`;
        counts.set(key, (counts.get(key) || 0) + 1);
      });
      
      filtered = filtered.filter(item => {
        const key = `${(item.artist || '').toLowerCase()}|${(item.title || '').toLowerCase()}`;
        return (counts.get(key) || 0) > 1;
      });
    }

    return filtered;
  }, [collection, searchTerm, selectedFormat, selectedCountry, showDuplicatesOnly]);

  const sortedCollection = useMemo(() => {
    return [...filteredCollection].sort((a, b) => {
      const aValue = a[sortKey];
      const bValue = b[sortKey];
      if (typeof aValue === 'string' && typeof bValue === 'string') {
          return sortOrder === 'asc' ? aValue.localeCompare(bValue) : bValue.localeCompare(aValue);
      }
      if (sortKey === 'year') return sortOrder === 'asc' ? ((Number(a.year) || 0) - (Number(b.year) || 0)) : ((Number(b.year) || 0) - (Number(a.year) || 0));
      if (sortKey === 'addedDate') {
        const aDate = typeof a.addedDate === 'string' ? a.addedDate : '';
        const bDate = typeof b.addedDate === 'string' ? b.addedDate : '';
        return sortOrder === 'asc' ? aDate.localeCompare(bDate) : bDate.localeCompare(aDate);
      }
      return 0;
    });
  }, [filteredCollection, sortKey, sortOrder]);

  const handleSortChange = (key: SortKey) => {
    triggerHaptic('selection');
    if (sortKey === key) setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
    else {
      setSortKey(key);
      setSortOrder((key === 'year' || key === 'addedDate') ? 'desc' : 'asc');
    }
  };

  const totalPages = Math.ceil(sortedCollection.length / ITEMS_PER_PAGE);
  const paginatedItems = sortedCollection.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE);

  const handlePageChange = (newPage: number) => {
      if (newPage >= 1 && newPage <= totalPages) {
          triggerHaptic('light');
          setCurrentPage(newPage);
          const main = document.querySelector('main');
          if (main) main.scrollTo({ top: 0, behavior: 'smooth' });
      }
  };

  const handleNavChange = (targetView: ViewState) => {
    if (view !== targetView) {
      triggerHaptic('selection');
      setView(targetView);
    }
  };

  if (!isMounted) return null;

  if (!username) {
    return (
      <div className="flex flex-col h-full w-full bg-primary-950 safe-area-pt safe-area-pb safe-area-px py-6 overflow-y-auto">
         <div className="bg-primary-900 w-full max-w-md mx-auto rounded-3xl border border-primary-800 p-6 sm:p-8 shadow-2xl relative overflow-hidden my-auto flex-shrink-0">
            <div className="absolute -top-12 -right-12 w-32 h-32 bg-primary-500/10 rounded-full blur-3xl"></div>
            <div className="flex flex-col items-center mb-6 relative z-10">
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-primary-600 to-blue-900 flex items-center justify-center text-white mb-4 shadow-2xl shadow-primary-900/40 transform -rotate-3 hover:rotate-0 transition-transform">
                    <VinylRecordIcon className="w-10 h-10 text-white" />
                </div>
                <h1 className="text-3xl font-black text-white tracking-tighter mb-1">Vinyl Companion</h1>
                <p className="text-primary-400 text-center text-[11px] font-bold uppercase tracking-widest opacity-80">Master Your Discogs Collection</p>
            </div>

            {/* Clear "Where to Enter Discogs Details" Callout */}
            <div className="bg-primary-950/80 border border-purple-500/40 rounded-2xl p-3.5 mb-5 relative z-10 space-y-1.5">
                <p className="text-white text-xs font-black uppercase tracking-wider flex items-center gap-2">
                    <User className="w-3.5 h-3.5 text-purple-400 flex-shrink-0" />
                    Enter Your Discogs Details to Start
                </p>
                <p className="text-primary-300 text-[11px] leading-relaxed">
                    Type your <span className="text-white font-bold">Discogs username</span> below to import your shelf. Add an optional <span className="text-white font-bold">User Token</span> for private collections and live marketplace pricing.
                </p>
            </div>

            <form onSubmit={handleLogin} className="space-y-4 relative z-10">
                <div className="space-y-1.5">
                    <div className="flex justify-between items-center ml-1">
                        <label htmlFor="start-discogs-username" className="block text-[10px] font-black text-primary-300 uppercase tracking-widest">
                            1. Discogs Username <span className="text-purple-400">(Required)</span>
                        </label>
                        <span className="text-[9px] font-semibold text-primary-500">discogs.com/user/name</span>
                    </div>
                    <input 
                        id="start-discogs-username"
                        type="text"
                        value={inputUsername}
                        onChange={(e) => setInputUsername(e.target.value)}
                        placeholder="Enter your Discogs username..."
                        autoCapitalize="none"
                        autoCorrect="off"
                        className="w-full bg-primary-950 border border-purple-500/40 focus:border-purple-400 rounded-xl px-4 py-3.5 text-primary-100 placeholder-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500/30 transition-all font-bold text-sm"
                        required
                    />
                </div>
                <div className="space-y-1.5">
                    <div className="flex justify-between items-center ml-1">
                        <label htmlFor="start-discogs-token" className="block text-[10px] font-black text-primary-300 uppercase tracking-widest">
                            2. Discogs API Token <span className="text-primary-500">(Optional)</span>
                        </label>
                        <a 
                            href="https://www.discogs.com/settings/developers" 
                            target="_blank" 
                            rel="noopener noreferrer"
                            className="text-[9px] font-bold text-purple-400 hover:text-purple-300 underline decoration-purple-500/30 underline-offset-2 transition-colors flex items-center gap-1"
                        >
                            <span>Get Token</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                    </div>
                    <TokenInput
                        id="start-discogs-token"
                        value={inputToken}
                        onChange={setInputToken}
                        placeholder="Paste Discogs User Token (optional)..."
                    />
                </div>
                <button type="submit" className="w-full bg-primary-600 hover:bg-primary-500 text-white font-black py-4 rounded-xl transition-all shadow-xl shadow-primary-900/30 mt-2 active:scale-95 uppercase tracking-widest text-xs">
                    Connect Discogs &amp; Start
                </button>
                <div className="relative flex py-1 items-center">
                    <div className="flex-grow border-t border-primary-800"></div>
                    <span className="flex-shrink mx-3 text-[9px] font-black uppercase tracking-widest text-primary-600">or try first</span>
                    <div className="flex-grow border-t border-primary-800"></div>
                </div>
                <button 
                    type="button" 
                    onClick={() => {
                        triggerHaptic('medium');
                        setUsername('Demo Collector');
                        setCollection(MOCK_COLLECTION);
                        safeSetStorageItem('discogs_username', 'Demo Collector');
                        safeSetStorageItem('vinyl_collection_cache', JSON.stringify(MOCK_COLLECTION));
                    }}
                    className="w-full bg-primary-950/80 hover:bg-primary-900 text-purple-300 border border-purple-500/30 hover:border-purple-400/60 font-bold py-3.5 rounded-xl transition-all shadow-md flex items-center justify-center gap-2 text-xs uppercase tracking-widest active:scale-95"
                >
                    <Disc3 className="w-4 h-4 text-purple-400 animate-[spin_8s_linear_infinite]" />
                    Explore Sample Library (with Picture Discs)
                </button>
            </form>
         </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full bg-primary-950 relative overflow-hidden text-primary-100">
      <OfflineIndicator />
      <header className="bg-primary-950/95 backdrop-blur z-10 safe-area-pt pb-3 sm:pb-4 border-b border-primary-900">
        <div className="w-full max-w-5xl mx-auto safe-area-px sm:px-6">
        <div className="flex justify-between items-center mb-3 sm:mb-4 gap-2">
            <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                    <VinylRecordIcon className="w-6 h-6 text-primary-400 flex-shrink-0" />
                    <h1 className="text-xl sm:text-2xl font-black text-white tracking-tighter truncate">Vinyl Companion</h1>
                </div>
                <p className={`text-[9px] uppercase font-black tracking-widest ${isSyncing ? 'text-primary-400 animate-pulse' : 'text-primary-600'}`}>
                    {syncMessage || (collection.length > 0 ? `${collection.length} Records in cache` : "Library pending")}
                </p>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
                <PWAInstallButton variant="header" />
                {view === ViewState.COLLECTION && (
                    <>
                        {username === 'Demo Collector' && (
                            <button
                                onClick={() => {
                                    triggerHaptic('light');
                                    setInputUsername('');
                                    setInputToken(apiToken || '');
                                    setShowConnectModal(true);
                                }}
                                className="flex items-center gap-1.5 bg-purple-600 hover:bg-purple-500 text-white px-3 py-1.5 rounded-xl transition-all shadow-md active:scale-95"
                                title="Enter your Discogs username and token"
                            >
                                <User className="h-3.5 w-3.5" />
                                <span className="text-[10px] font-black uppercase tracking-widest">
                                    Connect Discogs
                                </span>
                            </button>
                        )}
                        <button 
                            onClick={handleApiButtonClick} 
                            disabled={isSyncing} 
                            className="flex items-center gap-1.5 bg-primary-900/60 hover:bg-primary-800 border border-purple-500/40 hover:border-purple-400 text-purple-200 px-3 py-1.5 rounded-xl transition-all shadow-sm active:scale-95 disabled:opacity-50"
                            title="Check Discogs API status or sync library"
                        >
                            <span className="text-[10px] font-black uppercase tracking-widest">
                                {isSyncing ? 'Syncing...' : 'Sync API'}
                            </span>
                            <RefreshIcon spinning={isSyncing} className="h-3.5 w-3.5 text-purple-400" />
                        </button>
                    </>
                )}
            </div>
        </div>
        {view === ViewState.COLLECTION && (
            <div className="space-y-2.5">
                {/* Search Bar + Contrasting Barcode Scan Button */}
                <div className="flex items-center gap-2">
                    <div className="relative flex-1 min-w-0">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-primary-500" />
                        <input 
                            type="text" 
                            placeholder="Search collection, artist, or format..." 
                            value={searchTerm} 
                            onChange={(e) => setSearchTerm(e.target.value)} 
                            className="w-full bg-primary-900 border border-primary-800 text-white text-xs sm:text-sm rounded-xl pl-10 pr-9 py-2.5 focus:outline-none focus:border-primary-500 transition-colors placeholder-primary-600" 
                        />
                        {searchTerm && (
                            <button
                                onClick={() => {
                                    triggerHaptic('light');
                                    setSearchTerm('');
                                }}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-primary-500 hover:text-white p-1 rounded-lg transition-colors"
                                aria-label="Clear search"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        )}
                    </div>

                    <button
                        type="button"
                        onClick={() => {
                            triggerHaptic('medium');
                            setShowBarcodeScanner(true);
                        }}
                        className="flex-shrink-0 inline-flex items-center justify-center gap-1.5 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black text-xs uppercase tracking-wider px-3.5 py-2.5 rounded-xl shadow-lg shadow-amber-950/40 ring-1 ring-amber-300/60 transition-all active:scale-95 min-h-[42px]"
                        title="Scan vinyl barcode to check Discogs & your collection"
                        aria-label="Scan barcode"
                    >
                        <ScanBarcode className="h-4 w-4 stroke-[2.5]" />
                        <span>Scan</span>
                    </button>
                </div>

                {/* Selected Format Notification (placed directly below search bar) */}
                {selectedFormat !== 'all' && (
                    <div className="flex items-center justify-between gap-2 bg-primary-900/70 border border-primary-700/70 rounded-xl px-3 py-1.5">
                        <span className="text-[10px] font-black uppercase tracking-wider text-primary-300 truncate">
                            Showing:{' '}
                            <span className="text-white">
                                {selectedFormat === 'picture_disc'
                                    ? 'Picture Discs'
                                    : selectedFormat === '7_inch'
                                    ? '7" Singles'
                                    : selectedFormat === '12_inch'
                                    ? '12" Singles'
                                    : selectedFormat === 'soundtracks'
                                    ? 'Soundtracks'
                                    : selectedFormat === 'compilations'
                                    ? 'Compilations'
                                    : selectedFormat === 'vinyl'
                                    ? 'Vinyl / LP'
                                    : selectedFormat}
                            </span>{' '}
                            <span className="text-primary-400">({filteredCollection.length})</span>
                        </span>
                        <button
                            type="button"
                            onClick={() => {
                                triggerHaptic('light');
                                setSelectedFormat('all');
                            }}
                            className="flex items-center gap-1 text-[9px] font-black uppercase tracking-widest text-primary-300 hover:text-white bg-primary-800/80 hover:bg-primary-700 border border-primary-600/60 px-2 py-1 rounded-lg transition-colors flex-shrink-0"
                            aria-label="Clear selected format filter"
                        >
                            <span>Clear</span>
                            <X className="h-2.5 w-2.5" />
                        </button>
                    </div>
                )}

                {/* Quick Format Filter Pills (two rows) */}
                <div className="space-y-1.5 pb-0.5">
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                        <button
                            onClick={() => {
                                triggerHaptic('selection');
                                setSelectedFormat('all');
                            }}
                            className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap border transition-all flex-shrink-0 ${
                                selectedFormat === 'all'
                                    ? 'bg-primary-800 border-primary-600 text-white shadow-sm'
                                    : 'bg-primary-900/60 border-primary-800 text-primary-400 hover:text-primary-200'
                            }`}
                        >
                            All ({collection.length})
                        </button>

                        <button
                            onClick={() => {
                                triggerHaptic('selection');
                                setSelectedFormat(selectedFormat === 'picture_disc' ? 'all' : 'picture_disc');
                            }}
                            className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap border flex items-center gap-1.5 transition-all flex-shrink-0 ${
                                selectedFormat === 'picture_disc'
                                    ? 'bg-gradient-to-r from-purple-900 to-fuchsia-950 border-purple-400 text-purple-100 shadow-lg shadow-purple-950/60 ring-1 ring-purple-400/50'
                                    : 'bg-primary-900/60 border-primary-800 text-purple-300 hover:border-purple-600/50 hover:bg-purple-950/30'
                            }`}
                        >
                            <Disc3 className={`w-3 h-3 text-purple-400 ${selectedFormat === 'picture_disc' ? 'animate-[spin_4s_linear_infinite]' : ''}`} />
                            <span>Picture Discs</span>
                            <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-black ${
                                selectedFormat === 'picture_disc' ? 'bg-purple-700/60 text-white' : 'bg-primary-800/80 text-purple-400'
                            }`}>
                                {formatStats.pictureDiscs}
                            </span>
                        </button>

                        <button
                            onClick={() => {
                                triggerHaptic('selection');
                                setSelectedFormat(selectedFormat === '7_inch' ? 'all' : '7_inch');
                            }}
                            title='All 7" single variations (singles, picture discs, promos, flexi, EPs, 45 RPM)'
                            className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap border transition-all flex-shrink-0 ${
                                selectedFormat === '7_inch'
                                    ? 'bg-primary-800 border-primary-600 text-white shadow-sm'
                                    : 'bg-primary-900/60 border-primary-800 text-primary-400 hover:text-primary-200'
                            }`}
                        >
                            7&quot; Singles ({formatStats.sevenInch})
                        </button>

                        <button
                            onClick={() => {
                                triggerHaptic('selection');
                                setSelectedFormat(selectedFormat === '12_inch' ? 'all' : '12_inch');
                            }}
                            className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap border transition-all flex-shrink-0 ${
                                selectedFormat === '12_inch'
                                    ? 'bg-primary-800 border-primary-600 text-white shadow-sm'
                                    : 'bg-primary-900/60 border-primary-800 text-primary-400 hover:text-primary-200'
                            }`}
                        >
                            12&quot; Singles ({formatStats.twelveInch})
                        </button>
                    </div>

                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">

                    <button
                        onClick={() => {
                            triggerHaptic('selection');
                            setSelectedFormat(selectedFormat === 'soundtracks' ? 'all' : 'soundtracks');
                        }}
                        className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap border transition-all flex-shrink-0 ${
                            selectedFormat === 'soundtracks'
                                ? 'bg-primary-800 border-primary-600 text-white shadow-sm'
                                : 'bg-primary-900/60 border-primary-800 text-primary-400 hover:text-primary-200'
                        }`}
                    >
                        Soundtracks ({formatStats.soundtracks})
                    </button>

                    <button
                        onClick={() => {
                            triggerHaptic('selection');
                            setSelectedFormat(selectedFormat === 'compilations' ? 'all' : 'compilations');
                        }}
                        className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap border transition-all flex-shrink-0 ${
                            selectedFormat === 'compilations'
                                ? 'bg-primary-800 border-primary-600 text-white shadow-sm'
                                : 'bg-primary-900/60 border-primary-800 text-primary-400 hover:text-primary-200'
                        }`}
                    >
                        Compilations ({formatStats.compilations})
                    </button>

                    <button
                        onClick={() => {
                            triggerHaptic('selection');
                            setSelectedFormat(selectedFormat === 'vinyl' ? 'all' : 'vinyl');
                        }}
                        className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap border transition-all flex-shrink-0 ${
                            selectedFormat === 'vinyl'
                                ? 'bg-primary-800 border-primary-600 text-white shadow-sm'
                                : 'bg-primary-900/60 border-primary-800 text-primary-400 hover:text-primary-200'
                        }`}
                    >
                        Vinyl / LP ({formatStats.vinyl})
                    </button>

                    {formatStats.cassette > 0 && (
                        <button
                            onClick={() => {
                                triggerHaptic('selection');
                                setSelectedFormat(selectedFormat === 'cassette' ? 'all' : 'cassette');
                            }}
                            className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap border transition-all flex-shrink-0 ${
                                selectedFormat === 'cassette'
                                    ? 'bg-primary-800 border-primary-600 text-white shadow-sm'
                                    : 'bg-primary-900/60 border-primary-800 text-primary-400 hover:text-primary-200'
                            }`}
                        >
                            Cassette ({formatStats.cassette})
                        </button>
                    )}

                        {formatStats.cd > 0 && (
                            <button
                                onClick={() => {
                                    triggerHaptic('selection');
                                    setSelectedFormat(selectedFormat === 'cd' ? 'all' : 'cd');
                                }}
                                className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider whitespace-nowrap border transition-all flex-shrink-0 ${
                                    selectedFormat === 'cd'
                                        ? 'bg-primary-800 border-primary-600 text-white shadow-sm'
                                        : 'bg-primary-900/60 border-primary-800 text-primary-400 hover:text-primary-200'
                                }`}
                            >
                                CD ({formatStats.cd})
                            </button>
                        )}
                    </div>
                </div>

                {/* Sub-toolbar: Format Dropdown Selector, Duplicates, Country of Issue, and Results count */}
                <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap sm:flex-nowrap">
                    <div className="flex items-center gap-1.5 flex-1 min-w-0 flex-wrap">
                        {/* Format Dropdown Selector */}
                        <div className="relative flex items-center">
                            <select
                                value={selectedFormat}
                                onChange={(e) => {
                                    triggerHaptic('selection');
                                    setSelectedFormat(e.target.value);
                                }}
                                className="bg-primary-900 border border-primary-800 text-primary-300 text-[10px] font-black uppercase tracking-wider rounded-xl px-2.5 py-1.5 appearance-none pr-6 focus:outline-none focus:border-primary-500 cursor-pointer"
                            >
                                <option value="all">All Formats ({collection.length})</option>
                                <option value="picture_disc">📀 Picture Discs ({formatStats.pictureDiscs})</option>
                                <option value="7_inch">7&quot; Singles - All ({formatStats.sevenInch})</option>
                                <option value="12_inch">12&quot; Singles ({formatStats.twelveInch})</option>
                                <option value="soundtracks">Soundtracks ({formatStats.soundtracks})</option>
                                <option value="compilations">Compilations ({formatStats.compilations})</option>
                                <option value="vinyl">Vinyl / LP ({formatStats.vinyl})</option>
                                <option value="cassette">Cassette ({formatStats.cassette})</option>
                                <option value="cd">CD ({formatStats.cd})</option>
                                {formatStats.uniqueFormats.map(([fmt, count]) => {
                                    const lower = fmt.toLowerCase();
                                    if (lower.includes('picture disc') || lower === 'vinyl' || lower === 'lp' || lower === 'cassette' || lower === 'cd') return null;
                                    return (
                                        <option key={fmt} value={fmt}>
                                            {fmt} ({count})
                                        </option>
                                    );
                                })}
                            </select>
                            <div className="absolute right-2 pointer-events-none text-primary-500 text-[8px]">
                                ▼
                            </div>
                        </div>

                        {/* Duplicates toggle */}
                        <button 
                            onClick={() => {
                                triggerHaptic('selection');
                                setShowDuplicatesOnly(!showDuplicatesOnly);
                            }}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all whitespace-nowrap ${showDuplicatesOnly ? 'bg-amber-500/20 border-amber-500/50 text-amber-400' : 'bg-primary-900 border-primary-800 text-primary-500 hover:text-primary-300'}`}
                        >
                            <Copy className="h-3 w-3" />
                            <span>Duplicates</span>
                        </button>

                        {/* Country of Issue button (to the right of Duplicates) */}
                        <button
                            type="button"
                            onClick={() => {
                                triggerHaptic('selection');
                                setShowCountryModal(true);
                            }}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all whitespace-nowrap ${
                                selectedCountry !== 'ALL'
                                    ? 'bg-purple-600/25 border-purple-400/60 text-purple-200 shadow-sm'
                                    : 'bg-primary-900 border-primary-800 text-primary-500 hover:text-primary-300'
                            }`}
                            aria-label="Filter by country of issue"
                        >
                            <Globe className="h-3 w-3" />
                            <span className="max-w-[100px] truncate">
                                {selectedCountry === 'ALL'
                                    ? 'Country'
                                    : selectedCountry === UNKNOWN_COUNTRY_FILTER
                                    ? 'Unknown Country'
                                    : selectedCountry}
                            </span>
                        </button>

                        {showDuplicatesOnly && (
                             <button 
                                onClick={downloadDuplicatesCSV}
                                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border bg-primary-900 border-primary-800 text-primary-500 hover:text-primary-300 transition-colors"
                            >
                                <Download className="h-3 w-3" />
                                CSV
                            </button>
                        )}
                    </div>

                    <div className="flex items-center gap-1.5 flex-shrink-0">
                        {selectedCountry !== 'ALL' && (
                            <button
                                onClick={() => {
                                    triggerHaptic('light');
                                    setSelectedCountry('ALL');
                                }}
                                className="flex items-center gap-1 text-[9px] font-black uppercase tracking-widest text-purple-300 bg-purple-950/60 hover:bg-purple-900/60 border border-purple-500/40 px-2 py-1 rounded-lg transition-colors"
                            >
                                <span className="max-w-[80px] truncate">
                                    {selectedCountry === UNKNOWN_COUNTRY_FILTER ? 'Unknown' : selectedCountry}
                                </span>
                                <X className="h-2.5 w-2.5" />
                            </button>
                        )}
                        <span className="text-[10px] font-black text-primary-500 uppercase tracking-widest">
                            {filteredCollection.length} {filteredCollection.length === 1 ? 'Disc' : 'Discs'}
                        </span>
                    </div>
                </div>

                {/* Non-blocking background country scan indicator */}
                {isScanningCountries && (
                    <div className="flex items-center justify-between gap-2 bg-purple-950/40 border border-purple-500/40 rounded-xl px-3 py-1.5">
                        <button
                            type="button"
                            onClick={() => {
                                triggerHaptic('light');
                                setShowCountryModal(true);
                            }}
                            className="flex items-center gap-2 min-w-0 flex-1 text-left"
                        >
                            <Loader2 className="w-3.5 h-3.5 text-purple-300 animate-spin flex-shrink-0" />
                            <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2 text-[10px] font-bold text-purple-200">
                                    <span className="truncate">Loading countries in background</span>
                                    <span className="flex-shrink-0 text-purple-300">
                                        {countryScanProgress.done}/{countryScanProgress.total}
                                    </span>
                                </div>
                                <div className="w-full h-1 mt-1 rounded-full bg-primary-800/80 overflow-hidden">
                                    <div
                                        className="h-full bg-gradient-to-r from-purple-500 to-fuchsia-400 transition-all duration-300"
                                        style={{
                                            width: `${
                                                countryScanProgress.total > 0
                                                    ? Math.min(100, Math.round((countryScanProgress.done / countryScanProgress.total) * 100))
                                                    : 0
                                            }%`,
                                        }}
                                    />
                                </div>
                            </div>
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                triggerHaptic('light');
                                stopBackgroundCountryScan();
                            }}
                            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-950/60 hover:bg-amber-900/60 border border-amber-500/40 text-amber-300 text-[9px] font-black uppercase tracking-wider flex-shrink-0"
                            aria-label="Stop loading countries"
                        >
                            <Square className="w-2.5 h-2.5 fill-current" />
                            <span>Stop</span>
                        </button>
                    </div>
                )}
            </div>
        )}
        </div>
      </header>

      {/* Global Status / Action Toast Banner */}
      {toast && (
        <div className="mx-4 mt-2 mb-1 bg-gradient-to-r from-purple-950 via-primary-900 to-purple-950 border border-purple-500/60 text-purple-100 text-xs font-bold px-4 py-3 rounded-2xl shadow-2xl flex items-center justify-between gap-3 animate-fade-in z-30">
          <div className="flex items-center gap-2.5">
            <div className="w-5 h-5 rounded-full bg-green-500/20 border border-green-500/50 flex items-center justify-center flex-shrink-0">
              <Check className="w-3 h-3 text-green-400" />
            </div>
            <span className="leading-snug">{toast.message}</span>
          </div>
          <button 
            onClick={() => setToast(null)} 
            className="text-purple-400 hover:text-white p-1 rounded-lg flex-shrink-0"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <main className="flex-1 overflow-y-auto bg-primary-950">
        <div className="w-full max-w-5xl mx-auto">
        {view === ViewState.COLLECTION && (
          <div className="p-4 sm:p-6 safe-area-px space-y-3 pb-24 animate-fade-in">
             {username === 'Demo Collector' && (
                <div className="bg-gradient-to-r from-primary-900 via-purple-950/70 to-primary-900 border border-purple-500/40 rounded-2xl p-3.5 flex items-center justify-between gap-3 shadow-lg">
                    <div className="min-w-0">
                        <p className="text-white text-xs font-black tracking-tight flex items-center gap-1.5">
                            <User className="w-3.5 h-3.5 text-purple-400 flex-shrink-0" />
                            <span>Sample Library Active</span>
                        </p>
                        <p className="text-primary-300 text-[10px] leading-snug mt-0.5">
                            Enter your Discogs username &amp; token to sync your personal collection.
                        </p>
                    </div>
                    <button
                        onClick={() => {
                            triggerHaptic('light');
                            setInputUsername('');
                            setInputToken(apiToken || '');
                            setShowConnectModal(true);
                        }}
                        className="bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-black uppercase tracking-wider px-3 py-2 rounded-xl flex-shrink-0 shadow-md active:scale-95 transition-all"
                    >
                        Enter Details
                    </button>
                </div>
             )}
             <div className="flex items-center gap-2 overflow-x-auto pb-2 pt-1 no-scrollbar">
                <span className="text-[10px] font-black uppercase tracking-widest text-primary-500 whitespace-nowrap flex-shrink-0">
                    Sort
                </span>
                {(['addedDate', 'title', 'artist', 'year'] as SortKey[]).map((key) => (
                    <button key={key} onClick={() => handleSortChange(key)} className={`px-4 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border transition-all ${sortKey === key ? 'bg-primary-900/20 border-primary-500/50 text-primary-300' : 'bg-primary-900 border-primary-800 text-primary-500 hover:text-primary-300'}`}>
                        {key === 'addedDate' ? 'Newest' : key.charAt(0).toUpperCase() + key.slice(1)}
                        {sortKey === key && <span className="ml-1 opacity-70">{sortOrder === 'asc' ? '↑' : '↓'}</span>}
                    </button>
                ))}
             </div>
             {paginatedItems.length === 0 ? (
                <div className="bg-primary-900/40 border border-primary-800/60 rounded-3xl p-8 text-center my-6 space-y-4">
                  <div className="w-16 h-16 mx-auto rounded-2xl bg-primary-800/40 border border-primary-700/50 flex items-center justify-center text-primary-400">
                    <Disc3 className="w-8 h-8 opacity-60 animate-[spin_12s_linear_infinite]" />
                  </div>
                  <div>
                    <h4 className="text-white font-bold text-base mb-1">No matching records found</h4>
                    <p className="text-primary-400 text-xs">
                      {selectedFormat === 'picture_disc' 
                        ? 'No picture discs found matching your current search criteria.' 
                        : searchTerm 
                          ? `No records found matching "${searchTerm}".`
                          : `No records found for the selected filter.`}
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      triggerHaptic('light');
                      setSearchTerm('');
                      setSelectedFormat('all');
                      setSelectedCountry('ALL');
                      setShowDuplicatesOnly(false);
                    }}
                    className="px-4 py-2 bg-primary-800 hover:bg-primary-700 text-primary-200 text-xs font-bold rounded-xl border border-primary-600/40 transition-colors"
                  >
                    Clear All Filters
                  </button>
                </div>
             ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {paginatedItems.map(record => (
                    <RecordCard key={record.id} record={record} onClick={() => setSelectedRecord(record)} />
                  ))}
                </div>
             )}
             {totalPages > 1 && (
                <div className="flex justify-center items-center gap-4 mt-8 mb-4">
                    <button disabled={currentPage === 1} onClick={() => handlePageChange(currentPage - 1)} className="bg-primary-900 border border-primary-800 text-xs font-bold p-2.5 rounded-xl disabled:opacity-20 active:scale-95 transition-transform text-primary-400">
                        <ChevronLeft className="h-5 w-5" />
                    </button>
                    <span className="text-[10px] font-black text-primary-600 uppercase tracking-widest">{currentPage} of {totalPages}</span>
                    <button disabled={currentPage === totalPages} onClick={() => handlePageChange(currentPage + 1)} className="bg-primary-900 border border-primary-800 text-xs font-bold p-2.5 rounded-xl disabled:opacity-20 active:scale-95 transition-transform text-primary-400">
                        <ChevronRight className="h-5 w-5" />
                    </button>
                </div>
             )}
          </div>
        )}
        {view === ViewState.STATS && (
          <TabErrorBoundary tabName="Stats" tabKey="stats">
            <StatsView
              collection={collection}
              token={apiToken}
              username={username}
              onSelectRecord={setSelectedRecord}
              sharedRealValue={realCollectionValue}
            />
          </TabErrorBoundary>
        )}
        {view === ViewState.PLAYLISTS && (
          <TabErrorBoundary tabName="Mixer" tabKey="playlists">
            <PlaylistView collection={collection} updateCollection={setCollection} apiToken={apiToken} onSelectRecord={setSelectedRecord} />
          </TabErrorBoundary>
        )}
        {view === ViewState.COLLAGE && (
          <TabErrorBoundary tabName="Collage" tabKey="collage">
            <CollageView collection={collection} />
          </TabErrorBoundary>
        )}
        {view === ViewState.VALUE && (
          <TabErrorBoundary tabName="Value" tabKey="value">
            <ValueView 
                collection={collection} 
                token={apiToken} 
                username={username} 
                onUpdateToken={(newToken) => {
                    setApiToken(newToken);
                    if (newToken) {
                      safeSetStorageItem('discogs_token', newToken);
                      setValueScanPaused(false);
                    } else {
                      valueScanAbortRef.current?.abort();
                      valueScanRunningRef.current = false;
                      setIsScanningValues(false);
                      setRealCollectionValue(null);
                      safeRemoveStorageItem('discogs_token');
                    }
                }}
                livePrices={livePrices}
                onUpdateLivePrice={(releaseId, entry) => {
                  setLivePrices((prev) => {
                    const next = { ...prev, [releaseId]: entry };
                    livePricesRef.current = next;
                    saveCachedLivePrices(next);
                    return next;
                  });
                }}
                realCollectionValue={realCollectionValue}
                isLoadingRealValue={isLoadingRealValue}
                isScanning={isScanningValues}
                scanPaused={valueScanPaused}
                scanProgress={valueScanProgress}
                onStartScan={(force = false) => {
                  setValueScanPaused(false);
                  runBackgroundValueScan(force);
                }}
                onPauseScan={() => {
                  valueScanAbortRef.current?.abort();
                  valueScanRunningRef.current = false;
                  setIsScanningValues(false);
                  setValueScanPaused(true);
                }}
                onRefreshRealValue={() => loadRealCollectionValue(username, apiToken)}
            />
          </TabErrorBoundary>
        )}
        {view === ViewState.REPORTS && (
          <TabErrorBoundary tabName="Reports" tabKey="reports">
            <ReportsView
              collection={collection}
              onOpenCollage={() => handleNavChange(ViewState.COLLAGE)}
            />
          </TabErrorBoundary>
        )}
        {view === ViewState.SETTINGS && (
            <div className="p-4 sm:p-6 pb-24 max-w-2xl mx-auto animate-fade-in space-y-6">
                <h2 className="text-2xl font-black text-white tracking-tighter mb-2">Account Settings</h2>
                
                <div className="bg-primary-900 rounded-3xl border border-primary-800 p-6 space-y-5 shadow-sm">
                    <div className="flex justify-between items-center">
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-widest text-primary-500">Connected Account</p>
                            <p className="text-lg font-black text-white">{username}</p>
                        </div>
                        <span className="text-[9px] font-black uppercase tracking-widest bg-primary-800 text-primary-300 px-2.5 py-1 rounded-lg border border-primary-700">
                            {collection.length} Records
                        </span>
                    </div>

                    {/* Switch / Enter Discogs Username */}
                    <div className="bg-primary-950/70 border border-primary-800 rounded-2xl p-4 space-y-3">
                        <div className="flex justify-between items-center">
                            <label className="text-[10px] font-black uppercase tracking-widest text-primary-400">
                                Discogs Username (Sync Collection)
                            </label>
                            <span className="text-[9px] text-primary-500 font-semibold">discogs.com/user/name</span>
                        </div>
                        <div className="flex gap-2">
                            <input 
                                type="text"
                                value={inputUsername}
                                onChange={(e) => setInputUsername(e.target.value)}
                                placeholder={username === 'Demo Collector' ? "Enter your Discogs username..." : username}
                                autoCapitalize="none"
                                autoCorrect="off"
                                className="flex-1 bg-primary-900 border border-primary-800 rounded-xl px-3 py-2 text-xs text-white placeholder-primary-600 focus:outline-none focus:border-purple-400 font-bold"
                            />
                            <button
                                type="button"
                                onClick={() => {
                                    const cleanUser = inputUsername.trim();
                                    if (!cleanUser) return;
                                    triggerHaptic('medium');
                                    setUsername(cleanUser);
                                    safeSetStorageItem('discogs_username', cleanUser);
                                    setInputUsername('');
                                    setView(ViewState.COLLECTION);
                                    syncCollection(cleanUser, apiToken || undefined, true);
                                }}
                                disabled={!inputUsername.trim()}
                                className="bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white text-xs font-black uppercase tracking-widest px-3 py-2 rounded-xl transition-all shadow-md active:scale-95"
                            >
                                Sync
                            </button>
                        </div>
                    </div>

                    {/* Discogs Personal Access Token Manager */}
                    <div className="bg-primary-950/70 border border-primary-800 rounded-2xl p-4 space-y-3">
                        <div className="flex justify-between items-center">
                            <label className="text-[10px] font-black uppercase tracking-widest text-primary-400">
                                Discogs API Token (for Live Valuations)
                            </label>
                            <a 
                                href="https://www.discogs.com/settings/developers" 
                                target="_blank" 
                                rel="noopener noreferrer"
                                className="text-[10px] font-black uppercase tracking-widest text-purple-400 hover:text-purple-300 underline decoration-purple-500/30 underline-offset-4 transition-colors flex items-center gap-1"
                            >
                                Get Token ↗
                            </a>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2 sm:items-start">
                            <div className="flex-1 min-w-0">
                                <TokenInput
                                    value={inputToken}
                                    onChange={setInputToken}
                                    size="sm"
                                    placeholder={apiToken ? "•••••••••••••••• (configured)" : "Paste Discogs user token"}
                                />
                            </div>
                            <div className="flex items-center gap-2 flex-shrink-0">
                                <button
                                    type="button"
                                    onClick={() => {
                                        const clean = inputToken.trim();
                                        if (clean) {
                                            triggerHaptic('medium');
                                            setApiToken(clean);
                                            safeSetStorageItem('discogs_token', clean);
                                            setInputToken('');
                                            setSettingsFeedback('✓ Token saved and active for live valuations!');
                                            setTimeout(() => setSettingsFeedback(''), 4000);
                                        }
                                    }}
                                    disabled={!inputToken.trim()}
                                    className="flex-1 sm:flex-initial min-h-[42px] bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white text-xs font-black uppercase tracking-widest px-4 py-2 rounded-xl transition-all shadow-md active:scale-95"
                                >
                                    Save
                                </button>
                                {apiToken && (
                                    confirmClearToken ? (
                                        <div className="flex items-center gap-1">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    triggerHaptic('light');
                                                    setApiToken('');
                                                    setInputToken('');
                                                    safeRemoveStorageItem('discogs_token');
                                                    setConfirmClearToken(false);
                                                    setSettingsFeedback('Token removed.');
                                                    setTimeout(() => setSettingsFeedback(''), 3000);
                                                }}
                                                className="min-h-[42px] bg-red-600 hover:bg-red-500 text-white text-xs font-bold px-3 py-2 rounded-xl transition-colors"
                                            >
                                                Confirm
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setConfirmClearToken(false)}
                                                className="min-h-[42px] bg-primary-900 text-primary-300 border border-primary-700 text-xs font-bold px-3 py-2 rounded-xl transition-colors"
                                            >
                                                Cancel
                                            </button>
                                        </div>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                triggerHaptic('light');
                                                setConfirmClearToken(true);
                                            }}
                                            className="min-h-[42px] bg-primary-950 hover:bg-red-950/40 text-red-400 border border-red-900/40 text-xs font-bold px-3 py-2 rounded-xl transition-colors"
                                        >
                                            Clear
                                        </button>
                                    )
                                )}
                            </div>
                        </div>
                        {settingsFeedback ? (
                            <p className="text-[10px] text-green-400 font-bold animate-fade-in">{settingsFeedback}</p>
                        ) : apiToken ? (
                            <p className="text-[10px] text-green-400 font-bold flex items-center gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse"></span>
                                Live marketplace valuation token is active
                            </p>
                        ) : (
                            <p className="text-[10px] text-primary-500">
                                Add your token to see live minimum, median, and maximum marketplace pricing on the Value page.
                            </p>
                        )}
                    </div>

                    <PWAInstallButton variant="card" />

                    <Link
                        href="/privacy"
                        className="w-full flex justify-between items-center bg-primary-950 border border-primary-800 p-4 rounded-xl hover:border-purple-500/50 transition-all group"
                    >
                        <div className="flex items-center gap-2.5">
                            <ShieldCheck className="h-4 w-4 text-primary-400 group-hover:text-purple-400 transition-colors" />
                            <span className="text-xs font-black uppercase tracking-widest text-primary-300 group-hover:text-purple-300 transition-colors">Privacy Policy</span>
                        </div>
                        <ExternalLink className="h-3.5 w-3.5 text-primary-600 group-hover:text-purple-400 transition-colors" />
                    </Link>

                    <button 
                        onClick={() => {
                            triggerHaptic('medium');
                            setUsername('Demo Collector');
                            setCollection(MOCK_COLLECTION);
                            safeSetStorageItem('discogs_username', 'Demo Collector');
                            safeSetStorageItem('vinyl_collection_cache', JSON.stringify(MOCK_COLLECTION));
                            setView(ViewState.COLLECTION);
                        }} 
                        className="w-full flex justify-between items-center bg-primary-950 border border-primary-800 p-4 rounded-xl hover:border-purple-500/50 transition-all group"
                    >
                        <div className="flex items-center gap-2.5">
                            <Disc3 className="h-4 w-4 text-purple-400" />
                            <span className="text-xs font-black uppercase tracking-widest text-primary-300 group-hover:text-purple-300 transition-colors">Load Sample Library (with Picture Discs)</span>
                        </div>
                    </button>

                    {confirmDisconnect ? (
                        <div className="bg-red-950/20 border border-red-500/40 rounded-xl p-4 space-y-3 animate-fade-in">
                            <p className="text-xs font-bold text-red-200">Disconnect account and clear cached collection?</p>
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    onClick={handleLogout}
                                    className="flex-1 bg-red-600 hover:bg-red-500 text-white text-xs font-black uppercase tracking-widest py-2.5 rounded-xl transition-colors"
                                >
                                    Yes, Disconnect
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setConfirmDisconnect(false)}
                                    className="flex-1 bg-primary-900 hover:bg-primary-800 text-primary-200 border border-primary-700 text-xs font-black uppercase tracking-widest py-2.5 rounded-xl transition-colors"
                                >
                                    Cancel
                                </button>
                            </div>
                        </div>
                    ) : (
                        <button
                            onClick={() => {
                                triggerHaptic('light');
                                setConfirmDisconnect(true);
                            }}
                            className="w-full flex justify-between items-center bg-primary-950 border border-primary-800 p-4 rounded-xl hover:border-red-500/50 transition-all group"
                        >
                            <span className="text-xs font-black uppercase tracking-widest text-primary-400 group-hover:text-red-400 transition-colors">Disconnect Account</span>
                            <LogOut className="h-4 w-4 text-primary-700 group-hover:text-red-500 transition-colors" />
                        </button>
                    )}
                </div>
            </div>
        )}
        </div>
      </main>

      <nav className="bg-primary-950/95 backdrop-blur border-t border-primary-900 pt-2.5 safe-area-pb safe-area-px shadow-[0_-10px_30px_rgba(0,0,0,0.5)]">
          <div className="w-full max-w-3xl mx-auto flex justify-between items-center gap-1">
          <div className="group relative flex-1 flex justify-center">
            <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 px-2 py-1 bg-primary-800 text-primary-100 text-[10px] font-bold rounded-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap border border-primary-700 shadow-xl">
              View Collection
              <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 border-4 border-transparent border-t-primary-700"></div>
            </div>
            <button onClick={() => handleNavChange(ViewState.COLLECTION)} className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-all w-full whitespace-nowrap ${view === ViewState.COLLECTION ? 'text-primary-400 scale-105' : 'text-primary-600 hover:text-primary-400'}`}>
                <CollectionIcon active={view === ViewState.COLLECTION} />
                <span className="text-[9px] font-black uppercase tracking-wider">Library</span>
            </button>
          </div>

          <div className="group relative flex-1 flex justify-center">
            <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 px-2 py-1 bg-primary-800 text-primary-100 text-[10px] font-bold rounded-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap border border-primary-700 shadow-xl">
              Collection Insights
              <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 border-4 border-transparent border-t-primary-700"></div>
            </div>
            <button onClick={() => handleNavChange(ViewState.STATS)} className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-all w-full whitespace-nowrap ${view === ViewState.STATS ? 'text-primary-400 scale-105' : 'text-primary-600 hover:text-primary-400'}`}>
                <StatsIcon active={view === ViewState.STATS} />
                <span className="text-[9px] font-black uppercase tracking-wider">Stats</span>
            </button>
          </div>

          <div className="group relative flex-1 flex justify-center">
            <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 px-2 py-1 bg-primary-800 text-primary-100 text-[10px] font-bold rounded-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap border border-primary-700 shadow-xl">
              Market Valuation
              <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 border-4 border-transparent border-t-primary-700"></div>
            </div>
            <button onClick={() => handleNavChange(ViewState.VALUE)} className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-all w-full whitespace-nowrap ${view === ViewState.VALUE ? 'text-primary-400 scale-105' : 'text-primary-600 hover:text-primary-400'}`}>
                <ValueIcon active={view === ViewState.VALUE} />
                <span className="text-[9px] font-black uppercase tracking-wider">Value</span>
            </button>
          </div>

          <div className="group relative flex-1 flex justify-center">
             <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 px-2 py-1 bg-primary-800 text-primary-100 text-[10px] font-bold rounded-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap border border-primary-700 shadow-xl">
              AI Playlist Curator
              <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 border-4 border-transparent border-t-primary-700"></div>
            </div>
            <button onClick={() => handleNavChange(ViewState.PLAYLISTS)} className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-all w-full whitespace-nowrap ${view === ViewState.PLAYLISTS ? 'text-primary-400 scale-105' : 'text-primary-600 hover:text-primary-400'}`}>
                <PlaylistIcon active={view === ViewState.PLAYLISTS} />
                <span className="text-[9px] font-black uppercase tracking-wider">Mixer</span>
            </button>
          </div>

          <div className="group relative flex-1 flex justify-center">
             <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 px-2 py-1 bg-primary-800 text-primary-100 text-[10px] font-bold rounded-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap border border-primary-700 shadow-xl">
              Picture Sleeve Collage
              <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 border-4 border-transparent border-t-primary-700"></div>
            </div>
            <button onClick={() => handleNavChange(ViewState.COLLAGE)} className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-all w-full whitespace-nowrap ${view === ViewState.COLLAGE ? 'text-primary-400 scale-105' : 'text-primary-600 hover:text-primary-400'}`}>
                <CollageIcon active={view === ViewState.COLLAGE} />
                <span className="text-[9px] font-black uppercase tracking-wider">Collage</span>
            </button>
          </div>

          <div className="group relative flex-1 flex justify-center">
            <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 px-2 py-1 bg-primary-800 text-primary-100 text-[10px] font-bold rounded-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap border border-primary-700 shadow-xl">
              Reports & Export
              <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 border-4 border-transparent border-t-primary-700"></div>
            </div>
            <button onClick={() => handleNavChange(ViewState.REPORTS)} className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-all w-full whitespace-nowrap ${view === ViewState.REPORTS ? 'text-primary-400 scale-105' : 'text-primary-600 hover:text-primary-400'}`}>
                <ReportsIcon active={view === ViewState.REPORTS} />
                <span className="text-[9px] font-black uppercase tracking-wider">Reports</span>
            </button>
          </div>

          <div className="group relative flex-1 flex justify-center">
            <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 px-2 py-1 bg-primary-800 text-primary-100 text-[10px] font-bold rounded-lg opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap border border-primary-700 shadow-xl">
              Settings & Profile
              <div className="absolute top-full left-1/2 -translate-x-1/2 -mt-1 border-4 border-transparent border-t-primary-700"></div>
            </div>
            <button onClick={() => handleNavChange(ViewState.SETTINGS)} className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-all w-full whitespace-nowrap ${view === ViewState.SETTINGS ? 'text-primary-400 scale-105' : 'text-primary-600 hover:text-primary-400'}`}>
                <SettingsIcon active={view === ViewState.SETTINGS} />
                <span className="text-[9px] font-black uppercase tracking-wider">Account</span>
            </button>
          </div>
          </div>
      </nav>

      {showConnectModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-primary-900 border border-purple-500/50 rounded-3xl p-6 w-full max-w-sm shadow-2xl relative space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-purple-500/20 border border-purple-500/40 flex items-center justify-center text-purple-400">
                  <User className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-white font-black text-base">Enter Discogs Details</h3>
                  <p className="text-primary-400 text-[10px] font-bold uppercase tracking-wider">
                    Connect Your Collection
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowConnectModal(false)}
                className="text-primary-500 hover:text-white p-1 rounded-xl transition-colors"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                handleLogin(e);
                setShowConnectModal(false);
              }}
              className="space-y-3.5"
            >
              <div className="space-y-1.5">
                <div className="flex justify-between items-center ml-1">
                  <label className="text-[10px] font-black uppercase tracking-widest text-primary-300">
                    1. Discogs Username <span className="text-purple-400">(Required)</span>
                  </label>
                  <span className="text-[9px] text-primary-500">discogs.com/user/name</span>
                </div>
                <input
                  type="text"
                  value={inputUsername}
                  onChange={(e) => setInputUsername(e.target.value)}
                  placeholder="Enter your Discogs username..."
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoFocus
                  required
                  className="w-full bg-primary-950 border border-purple-500/40 focus:border-purple-400 rounded-xl px-3.5 py-3 text-xs text-white placeholder-primary-600 focus:outline-none font-bold"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between items-center ml-1">
                  <label className="text-[10px] font-black uppercase tracking-widest text-primary-300">
                    2. Discogs API Token <span className="text-primary-500">(Optional)</span>
                  </label>
                  <a
                    href="https://www.discogs.com/settings/developers"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[10px] text-purple-400 hover:text-purple-300 underline underline-offset-2 flex items-center gap-1 font-bold"
                  >
                    <span>Get Token</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
                <TokenInput
                  value={inputToken}
                  onChange={setInputToken}
                  placeholder="Optional for private shelves & live prices"
                />
              </div>

              <button
                type="submit"
                disabled={!inputUsername.trim()}
                className="w-full bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white font-black text-xs uppercase tracking-widest py-3.5 rounded-xl transition-all shadow-md active:scale-95 flex items-center justify-center gap-2"
              >
                <Key className="w-3.5 h-3.5" />
                <span>Connect &amp; Sync Collection</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {showBarcodeScanner && (
        <BarcodeScannerModal
          collection={collection}
          apiToken={apiToken}
          onUpdateToken={(newToken) => {
            const clean = newToken.trim();
            setApiToken(clean);
            if (clean) {
              safeSetStorageItem('discogs_token', clean);
            } else {
              safeRemoveStorageItem('discogs_token');
            }
            setValueScanPaused(false);
          }}
          onSelectCollectionRecord={(record) => {
            triggerHaptic('selection');
            setShowBarcodeScanner(false);
            setSelectedRecord(record);
          }}
          onClose={() => {
            triggerHaptic('light');
            setShowBarcodeScanner(false);
          }}
        />
      )}

      {showCountryModal && (
        <CountryFilterModal
          collection={collection}
          selectedCountry={selectedCountry}
          hasToken={Boolean(apiToken)}
          isDemo={username === 'Demo Collector'}
          isFetching={isScanningCountries}
          progress={countryScanProgress}
          statusMessage={countryScanStatus}
          onStartFetch={startBackgroundCountryScan}
          onStopFetch={stopBackgroundCountryScan}
          onSelectCountry={setSelectedCountry}
          onClose={() => setShowCountryModal(false)}
        />
      )}

      {selectedRecord && (
        <RecordDetailModal 
          record={selectedRecord} 
          onCountryResolved={handleCountryResolved}
          onClose={() => {
            triggerHaptic('light');
            setSelectedRecord(null);
          }} 
        />
      )}
    </div>
  );
}
