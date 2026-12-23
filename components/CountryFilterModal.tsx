'use client';

import React, { useMemo, useState, useRef, useEffect } from 'react';
import { Globe, Search, X, Check, Loader2, RefreshCw, Square } from 'lucide-react';
import { RecordItem } from '../types';
import {
  getCollectionCountryCounts,
  fetchMissingCountriesProgressively,
  loadCountryCache,
} from '../lib/countryCache';
import { triggerHaptic } from '../services/haptics';

export const UNKNOWN_COUNTRY_FILTER = '__UNKNOWN__';

interface CountryFilterModalProps {
  collection: RecordItem[];
  selectedCountry: string;
  apiToken?: string;
  isDemo?: boolean;
  onSelectCountry: (country: string) => void;
  onCountriesUpdated: (updates: Record<number, string>) => void;
  onClose: () => void;
}

export const CountryFilterModal: React.FC<CountryFilterModalProps> = ({
  collection,
  selectedCountry,
  apiToken,
  isDemo = false,
  onSelectCountry,
  onCountriesUpdated,
  onClose,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isFetching, setIsFetching] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [cacheVersion, setCacheVersion] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const summary = useMemo(() => {
    void cacheVersion;
    const cache = loadCountryCache();
    return getCollectionCountryCounts(collection, cache);
  }, [collection, cacheVersion]);

  const filteredCountries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return summary.countries;
    return summary.countries.filter((entry) => entry.country.toLowerCase().includes(q));
  }, [summary.countries, searchQuery]);

  const handleFetchMissing = async () => {
    if (isFetching || summary.missingReleaseIds.length === 0) return;
    triggerHaptic('medium');
    const controller = new AbortController();
    abortRef.current = controller;
    setIsFetching(true);
    setStatusMessage('');
    setProgress({ done: 0, total: summary.missingReleaseIds.length });

    try {
      const result = await fetchMissingCountriesProgressively({
        releaseIds: summary.missingReleaseIds,
        token: apiToken || undefined,
        signal: controller.signal,
        onBatch: (batchUpdates, done, total) => {
          setProgress({ done, total });
          if (Object.keys(batchUpdates).length > 0) {
            onCountriesUpdated(batchUpdates);
          }
          setCacheVersion((v) => v + 1);
        },
      });

      if (result.rateLimited) {
        setStatusMessage(
          `Discogs rate limit reached. Saved ${result.fetched} new ${result.fetched === 1 ? 'country' : 'countries'} — wait a moment and tap again to continue.`
        );
      } else if (result.stoppedEarly) {
        setStatusMessage(
          `Paused. Saved ${result.fetched} new ${result.fetched === 1 ? 'country' : 'countries'} to your device cache.`
        );
      } else if (result.fetched > 0) {
        setStatusMessage(
          `Updated ${result.fetched} ${result.fetched === 1 ? 'release' : 'releases'} from Discogs.`
        );
      } else {
        setStatusMessage('Checked missing releases — no additional country details were listed on Discogs.');
      }
    } catch {
      setStatusMessage('Could not finish loading countries from Discogs. Progress so far is saved.');
    } finally {
      abortRef.current = null;
      setIsFetching(false);
    }
  };

  const handleStopFetch = () => {
    triggerHaptic('light');
    abortRef.current?.abort();
  };

  const handlePick = (value: string) => {
    triggerHaptic('selection');
    onSelectCountry(value);
    onClose();
  };

  const progressPct =
    progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 animate-fade-in">
      <div
        className="absolute inset-0 bg-primary-950/85 backdrop-blur-md"
        onClick={() => {
          triggerHaptic('light');
          onClose();
        }}
      />

      <div className="relative z-10 w-full max-w-md max-h-[82vh] bg-primary-900 border border-primary-700 rounded-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-primary-800/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-purple-600/20 border border-purple-500/40 flex items-center justify-center flex-shrink-0">
              <Globe className="w-4 h-4 text-purple-300" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black uppercase tracking-wider text-white truncate">
                Country of Issue
              </h3>
              <p className="text-[10px] font-bold text-primary-400">
                {summary.countries.length}{' '}
                {summary.countries.length === 1 ? 'country' : 'countries'} found in your collection
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onClose();
            }}
            className="text-primary-400 hover:text-white p-1.5 rounded-xl transition-colors"
            aria-label="Close country filter"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Discogs country lookup helper (only when missing releases exist and not in Demo mode) */}
        {!isDemo && summary.missingReleaseIds.length > 0 && (
          <div className="px-5 py-3 bg-primary-950/60 border-b border-primary-800/70 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] font-bold text-primary-300">
                  {summary.knownCount} of {collection.length} records have country data
                </p>
                <p className="text-[10px] text-primary-500 leading-tight mt-0.5">
                  Discogs stores issue countries on each release page and caches them locally once fetched.
                </p>
              </div>
              {isFetching ? (
                <button
                  type="button"
                  onClick={handleStopFetch}
                  className="px-3 py-1.5 rounded-xl bg-amber-950/60 hover:bg-amber-900/60 border border-amber-500/40 text-amber-300 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 flex-shrink-0"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleFetchMissing}
                  className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 flex-shrink-0 shadow-sm active:scale-95 transition-all"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Load ({summary.missingReleaseIds.length})</span>
                </button>
              )}
            </div>

            {isFetching && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] font-bold text-purple-300">
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Loading countries from Discogs...
                  </span>
                  <span>
                    {progress.done} / {progress.total}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-primary-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-purple-500 to-fuchsia-400 transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {statusMessage && (
          <div className="mx-5 mt-3 px-3 py-2 rounded-xl bg-primary-950/80 border border-primary-700 text-[11px] font-semibold text-primary-200">
            {statusMessage}
          </div>
        )}

        {/* Search input when there are many countries */}
        {summary.countries.length > 6 && (
          <div className="px-5 pt-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-primary-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter countries..."
                className="w-full bg-primary-950 border border-primary-800 focus:border-purple-500 rounded-xl pl-8 pr-8 py-2 text-xs text-white placeholder-primary-600 focus:outline-none font-semibold"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-primary-500 hover:text-white"
                  aria-label="Clear country search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Country list derived strictly from the collection */}
        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-1.5 custom-scrollbar">
          {/* All Countries */}
          <button
            type="button"
            onClick={() => handlePick('ALL')}
            className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-left transition-all ${
              selectedCountry === 'ALL'
                ? 'bg-purple-600/25 border-purple-400/70 text-white'
                : 'bg-primary-950/50 border-primary-800/80 text-primary-200 hover:bg-primary-800/50'
            }`}
          >
            <span className="text-xs font-black uppercase tracking-wider flex items-center gap-2">
              {selectedCountry === 'ALL' && <Check className="w-3.5 h-3.5 text-purple-300" />}
              <span>All Countries</span>
            </span>
            <span className="text-[10px] font-black text-primary-400 bg-primary-900 px-2 py-0.5 rounded-lg border border-primary-800">
              {collection.length}
            </span>
          </button>

          {filteredCountries.length === 0 && summary.countries.length > 0 && (
            <div className="py-6 text-center text-xs text-primary-500 font-semibold">
              No countries match &ldquo;{searchQuery}&rdquo;.
            </div>
          )}

          {summary.countries.length === 0 && !isFetching && (
            <div className="py-6 px-3 text-center space-y-1.5">
              <p className="text-xs font-bold text-primary-300">
                No countries loaded yet from your collection.
              </p>
              <p className="text-[11px] text-primary-500 leading-relaxed">
                Tap <span className="text-purple-300 font-bold">Load</span> above to pull real release countries from Discogs and build your list automatically.
              </p>
            </div>
          )}

          {filteredCountries.map(({ country, count }) => {
            const active = selectedCountry === country;
            return (
              <button
                key={country}
                type="button"
                onClick={() => handlePick(country)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-left transition-all ${
                  active
                    ? 'bg-purple-600/25 border-purple-400/70 text-white'
                    : 'bg-primary-950/40 border-primary-800/70 text-primary-200 hover:bg-primary-800/50'
                }`}
              >
                <span className="text-xs font-bold flex items-center gap-2 min-w-0">
                  {active && <Check className="w-3.5 h-3.5 text-purple-300 flex-shrink-0" />}
                  <span className="truncate">{country}</span>
                </span>
                <span className="text-[10px] font-black text-primary-400 bg-primary-900 px-2 py-0.5 rounded-lg border border-primary-800 flex-shrink-0">
                  {count}
                </span>
              </button>
            );
          })}

          {/* Unknown / Not Loaded */}
          {summary.unknownCount > 0 && !searchQuery.trim() && (
            <button
              type="button"
              onClick={() => handlePick(UNKNOWN_COUNTRY_FILTER)}
              className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border text-left transition-all mt-1 ${
                selectedCountry === UNKNOWN_COUNTRY_FILTER
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                  : 'bg-primary-950/30 border-primary-800/60 text-primary-400 hover:bg-primary-800/40'
              }`}
            >
              <span className="text-xs font-bold flex items-center gap-2">
                {selectedCountry === UNKNOWN_COUNTRY_FILTER && (
                  <Check className="w-3.5 h-3.5 text-amber-300" />
                )}
                <span>Unknown / Not Loaded</span>
              </span>
              <span className="text-[10px] font-black text-primary-500 bg-primary-900 px-2 py-0.5 rounded-lg border border-primary-800">
                {summary.unknownCount}
              </span>
            </button>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-primary-800/80 flex items-center justify-between gap-2 bg-primary-950/40">
          {selectedCountry !== 'ALL' ? (
            <button
              type="button"
              onClick={() => handlePick('ALL')}
              className="px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider text-primary-300 hover:text-white bg-primary-800/70 hover:bg-primary-800 border border-primary-700 transition-colors"
            >
              Clear Country
            </button>
          ) : (
            <span className="text-[10px] font-semibold text-primary-500">
              Values come directly from your collection
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onClose();
            }}
            className="px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider bg-primary-800 hover:bg-primary-700 text-white border border-primary-700 transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
