'use client';
import React, { useMemo, useState, useEffect } from 'react';
import { RecordItem } from '../types';
import {
  fetchCollectionValue,
  getEstimateData,
  convertCurrency,
  PriceSuggestions,
} from '../services/discogsService';
import { RecordCard } from './RecordCard';
import { triggerHaptic } from '../services/haptics';
import { ChevronDown, ChevronRight, X } from 'lucide-react';

interface StatsViewProps {
  collection: RecordItem[];
  token?: string;
  username?: string;
  onSelectRecord?: (record: RecordItem) => void;
  sharedRealValue?: PriceSuggestions | null;
}

const GENRE_COLORS = ['#c084fc', '#a855f7', '#9333ea', '#7e22ce', '#6b21a8', '#581c87', '#d8b4fe', '#e9d5ff'];
const DECADE_COLORS = ['#9333ea', '#a855f7', '#c084fc', '#7e22ce', '#6b21a8', '#d8b4fe', '#581c87', '#e9d5ff'];

function normalizeFormatCategory(rawFormat: unknown): string {
  const format = typeof rawFormat === 'string' && rawFormat.trim() ? rawFormat.trim() : 'Unknown';
  const f = format.toLowerCase();

  if (f.includes('picture disc')) return 'Picture Disc';

  const has7 = f.includes('7"');
  const has10 = f.includes('10"');
  const has12 = f.includes('12"');
  const isLP = f.includes('lp');
  const isSingle = f.includes('single');
  const isEP = f.includes('ep');
  const isAlbum = f.includes('album');

  if (has7) {
    if (isSingle) return '7" Single';
    if (isEP) return '7" EP';
    return '7" Vinyl';
  }

  if (has10) {
    if (isSingle) return '10" Single';
    if (isEP) return '10" EP';
    if (isLP || isAlbum) return '10" LP';
    return '10" Vinyl';
  }

  if (has12) {
    if (isLP || isAlbum) return '12" LP';
    if (isSingle) return '12" Single';
    if (isEP) return '12" EP';
    return '12" Vinyl';
  }

  if (isLP || isAlbum) return '12" LP';
  if (isEP) return 'EP';
  if (isSingle) return 'Single';

  if (f.includes('cd')) return 'CD';
  if (f.includes('dvd')) return 'DVD';
  if (f.includes('cassette')) return 'Cassette';
  if (f.includes('file') || f.includes('digital')) return 'Digital';

  if (f.includes('vinyl')) return 'Vinyl';

  return format;
}

function getSafeGenre(item: RecordItem): string {
  if (Array.isArray(item?.genre) && typeof item.genre[0] === 'string' && item.genre[0].trim()) {
    return item.genre[0].trim();
  }
  return 'Unknown';
}

function getSafeArtist(item: RecordItem): string {
  return typeof item?.artist === 'string' && item.artist.trim() ? item.artist.trim() : 'Unknown Artist';
}

export const StatsView: React.FC<StatsViewProps> = ({
  collection,
  token,
  username,
  onSelectRecord,
  sharedRealValue,
}) => {
  const [currency, setCurrency] = useState<'USD' | 'GBP'>('USD');
  const [localRealValue, setLocalRealValue] = useState<PriceSuggestions | null>(null);
  const [isLoadingValue, setIsLoadingValue] = useState(false);

  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);
  const [selectedArtist, setSelectedArtist] = useState<string | null>(null);
  const [selectedFormat, setSelectedFormat] = useState<string | null>(null);

  const safeCollection = useMemo(() => (Array.isArray(collection) ? collection.filter(Boolean) : []), [collection]);
  const realValue = sharedRealValue ?? localRealValue;

  useEffect(() => {
    try {
      const savedCurrency = localStorage.getItem('vinyl_currency');
      if (savedCurrency === 'USD' || savedCurrency === 'GBP') {
        setCurrency(savedCurrency);
      }
    } catch {
      // Ignore storage access errors in private browsing modes
    }

    if (token && username && username !== 'Demo Collector' && !sharedRealValue) {
      let active = true;
      setIsLoadingValue(true);
      fetchCollectionValue(username, token)
        .then((val) => {
          if (active && val) setLocalRealValue(val);
        })
        .catch(() => {
          // Ignore transient collection value fetch errors
        })
        .finally(() => {
          if (active) setIsLoadingValue(false);
        });
      return () => {
        active = false;
      };
    }
  }, [token, username, sharedRealValue]);

  const toggleCurrency = () => {
    triggerHaptic('selection');
    const newCurrency = currency === 'USD' ? 'GBP' : 'USD';
    setCurrency(newCurrency);
    try {
      localStorage.setItem('vinyl_currency', newCurrency);
    } catch {
      // Ignore storage access errors
    }
  };

  const genreData = useMemo(() => {
    const counts: Record<string, number> = {};
    safeCollection.forEach((item) => {
      const mainGenre = getSafeGenre(item);
      counts[mainGenre] = (counts[mainGenre] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [safeCollection]);

  const genreSegments = useMemo(() => {
    const total = safeCollection.length;
    if (total === 0 || genreData.length === 0) return [];

    // Cap visible slices at 8 so large libraries remain crisp and responsive on iPad/iPhone
    const topGenres = genreData.slice(0, 7);
    const remainingCount = genreData.slice(7).reduce((sum, g) => sum + g.value, 0);
    const chartItems =
      remainingCount > 0 ? [...topGenres, { name: 'Other', value: remainingCount }] : topGenres;

    const radius = 72;
    const circumference = 2 * Math.PI * radius;
    const gap = chartItems.length > 1 ? 3 : 0;
    let cumulativeOffset = 0;

    return chartItems.map((entry, index) => {
      const fraction = entry.value / total;
      const rawLength = fraction * circumference;
      const dashLength = Math.max(0, rawLength - gap);
      const offset = -cumulativeOffset;
      cumulativeOffset += rawLength;
      return {
        ...entry,
        percent: Math.round(fraction * 100),
        color: GENRE_COLORS[index % GENRE_COLORS.length],
        dashArray: `${dashLength} ${circumference}`,
        dashOffset: offset,
      };
    });
  }, [genreData, safeCollection.length]);

  const activeGenreSegment = useMemo(() => {
    if (!selectedGenre) return null;
    return genreSegments.find((s) => s.name === selectedGenre) ?? null;
  }, [genreSegments, selectedGenre]);

  const decadeData = useMemo(() => {
    const counts: Record<string, number> = {};
    safeCollection.forEach((item) => {
      const yr = Number(item?.year);
      if (!Number.isFinite(yr) || yr <= 0) return;
      const decadeStart = Math.floor(yr / 10) * 10;
      const label = `${decadeStart}'s`;
      counts[label] = (counts[label] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [safeCollection]);

  const totalValueEstimate = useMemo(() => {
    if (realValue && Number.isFinite(realValue.median)) return realValue.median;
    return safeCollection.reduce((acc, item) => {
      const est = getEstimateData(item);
      return acc + (Number.isFinite(est?.median) ? est.median : 0);
    }, 0);
  }, [safeCollection, realValue]);

  const formatCurrencyValue = (amount: number) => {
    const sourceCurrency = realValue ? realValue.currency : 'USD';
    const converted = convertCurrency(amount, sourceCurrency, currency);
    const safeNumber = Number.isFinite(converted) ? converted : 0;
    return (currency === 'USD' ? '$' : '£') + safeNumber.toLocaleString();
  };

  const topArtistsData = useMemo(() => {
    const counts: Record<string, number> = {};
    safeCollection.forEach((item) => {
      const artist = getSafeArtist(item);
      counts[artist] = (counts[artist] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);
  }, [safeCollection]);

  const maxArtistCount = useMemo(
    () => topArtistsData.reduce((max, a) => (a.value > max ? a.value : max), 1),
    [topArtistsData]
  );

  const formatData = useMemo(() => {
    const counts: Record<string, number> = {};
    safeCollection.forEach((item) => {
      const category = normalizeFormatCategory(item?.format);
      counts[category] = (counts[category] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [safeCollection]);

  const artistRecords = useMemo(() => {
    if (!selectedArtist) return [];
    return safeCollection.filter((item) => getSafeArtist(item) === selectedArtist);
  }, [safeCollection, selectedArtist]);

  const formatRecords = useMemo(() => {
    if (!selectedFormat) return [];
    return safeCollection.filter(
      (item) => normalizeFormatCategory(item?.format) === selectedFormat
    );
  }, [safeCollection, selectedFormat]);

  const handleToggleArtist = (artistName: string) => {
    triggerHaptic('selection');
    setSelectedArtist((prev) => (prev === artistName ? null : artistName));
  };

  const handleToggleFormat = (formatName: string) => {
    triggerHaptic('selection');
    setSelectedFormat((prev) => (prev === formatName ? null : formatName));
  };

  const handleToggleGenre = (genreName: string) => {
    triggerHaptic('selection');
    setSelectedGenre((prev) => (prev === genreName ? null : genreName));
  };

  const topGenre = genreSegments[0] ?? null;
  const centerDisplay = activeGenreSegment ?? topGenre;

  return (
    <div className="p-4 sm:p-6 safe-area-px space-y-6 pb-24 animate-fade-in bg-primary-950">
      <div className="grid grid-cols-2 gap-4">
        <div className="bg-primary-900 p-5 rounded-2xl border border-primary-800 shadow-sm">
          <p className="text-primary-500 text-[10px] uppercase font-black tracking-widest">Collection Size</p>
          <p className="text-3xl font-black text-white mt-1 tabular-nums">{safeCollection.length}</p>
        </div>
        <div className="bg-primary-900 p-5 rounded-2xl border border-primary-800 shadow-sm flex flex-col justify-between">
          <div>
            <p className="text-primary-500 text-[10px] uppercase font-black tracking-widest">
              {realValue ? 'Official Market Value' : 'Estimated Value'}
            </p>
            <p className="text-3xl font-black text-primary-400 mt-1 tabular-nums">
              {isLoadingValue ? '...' : formatCurrencyValue(totalValueEstimate)}
            </p>
          </div>
          <div className="mt-3">
            <button
              type="button"
              onClick={toggleCurrency}
              className="text-[10px] font-black uppercase tracking-widest bg-primary-800 hover:bg-primary-700 text-primary-300 px-3 py-1.5 rounded-lg border border-primary-700 transition-colors min-h-[34px]"
            >
              {currency}
            </button>
          </div>
        </div>
      </div>

      {/* Genre Distribution — lightweight native SVG donut (crash-free on iPad Safari) */}
      <div className="bg-primary-900 p-5 sm:p-6 rounded-2xl border border-primary-800 space-y-4">
        <div className="text-center sm:text-left">
          <h3 className="text-base font-black text-white uppercase tracking-tighter">Genre Distribution</h3>
          {genreSegments.length > 0 && (
            <p className="text-[11px] text-primary-400 mt-0.5">Tap a genre slice or label to inspect its share</p>
          )}
        </div>

        {genreSegments.length === 0 ? (
          <p className="text-xs text-primary-500 text-center py-8">No genre data available yet.</p>
        ) : (
          <div className="flex flex-col md:flex-row items-center gap-6">
            <div className="relative w-52 h-52 sm:w-56 sm:h-56 flex-shrink-0">
              <svg
                viewBox="0 0 200 200"
                className="w-full h-full -rotate-90"
                role="img"
                aria-label="Genre distribution chart"
              >
                <circle
                  cx="100"
                  cy="100"
                  r="72"
                  fill="none"
                  stroke="#1e0836"
                  strokeWidth="22"
                />
                {genreSegments.map((segment) => {
                  const isActive = selectedGenre === segment.name;
                  const isDimmed = Boolean(selectedGenre && !isActive);
                  return (
                    <circle
                      key={segment.name}
                      cx="100"
                      cy="100"
                      r="72"
                      fill="none"
                      stroke={segment.color}
                      strokeWidth={isActive ? 26 : 22}
                      strokeDasharray={segment.dashArray}
                      strokeDashoffset={segment.dashOffset}
                      strokeLinecap="butt"
                      opacity={isDimmed ? 0.35 : 1}
                      className="cursor-pointer transition-all duration-200"
                      onClick={() => handleToggleGenre(segment.name)}
                    />
                  );
                })}
              </svg>

              {centerDisplay && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6">
                  <span className="text-2xl font-black text-white tabular-nums leading-none">
                    {centerDisplay.percent}%
                  </span>
                  <span className="text-[11px] font-bold text-primary-300 mt-1 line-clamp-2">
                    {centerDisplay.name}
                  </span>
                  <span className="text-[10px] text-primary-400 tabular-nums mt-0.5">
                    {centerDisplay.value} {centerDisplay.value === 1 ? 'record' : 'records'}
                  </span>
                </div>
              )}
            </div>

            <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-2">
              {genreSegments.map((segment) => {
                const isActive = selectedGenre === segment.name;
                return (
                  <button
                    key={segment.name}
                    type="button"
                    onClick={() => handleToggleGenre(segment.name)}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border flex items-center justify-between gap-2 text-left transition-all active:scale-[0.99] ${
                      isActive
                        ? 'bg-primary-800/70 border-purple-400 shadow-md'
                        : 'bg-primary-950/60 border-primary-800/80 hover:border-primary-700'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-sm flex-shrink-0"
                        style={{ backgroundColor: segment.color }}
                      />
                      <span className="text-xs font-bold text-primary-100 truncate">
                        {segment.name}
                      </span>
                    </span>
                    <span className="text-xs font-black text-white tabular-nums flex-shrink-0">
                      {segment.value}
                      <span className="text-primary-400 font-semibold ml-1 text-[11px]">
                        ({segment.percent}%)
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Top Artists — interactive horizontal bar chart & Library-style drilldown */}
      <div className="bg-primary-900 p-5 sm:p-6 rounded-2xl border border-primary-800 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-black text-white uppercase tracking-tighter">Top Artists</h3>
            <p className="text-[11px] text-primary-400 mt-0.5">Select an artist to view their records</p>
          </div>
          {selectedArtist && (
            <button
              type="button"
              onClick={() => setSelectedArtist(null)}
              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-primary-950 border border-primary-700 text-primary-300 hover:text-white text-[11px] font-bold flex items-center gap-1 whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              Clear
            </button>
          )}
        </div>

        {topArtistsData.length === 0 ? (
          <p className="text-xs text-primary-500 text-center py-4">No artist data available yet.</p>
        ) : (
          <div className="space-y-2.5">
            {topArtistsData.map((artist) => {
              const active = selectedArtist === artist.name;
              const isDimmed = Boolean(selectedArtist && !active);
              const pct = Math.max(4, Math.round((artist.value / maxArtistCount) * 100));
              return (
                <button
                  key={artist.name}
                  type="button"
                  onClick={() => handleToggleArtist(artist.name)}
                  className={`w-full min-h-[48px] px-3 py-2.5 rounded-xl border text-left transition-all active:scale-[0.99] space-y-1.5 ${
                    active
                      ? 'bg-primary-800/70 border-purple-400 shadow-md'
                      : 'bg-primary-950/60 border-primary-800/80 hover:border-primary-700'
                  } ${isDimmed ? 'opacity-65' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 min-w-0">
                      {active ? (
                        <ChevronDown className="w-4 h-4 text-purple-300 flex-shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-primary-500 flex-shrink-0" />
                      )}
                      <span className="text-xs font-bold text-primary-100 truncate">
                        {artist.name}
                      </span>
                    </span>
                    <span className="text-xs font-black text-white tabular-nums flex-shrink-0">
                      {artist.value}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-primary-950 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        active ? 'bg-fuchsia-400' : 'bg-primary-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {selectedArtist && (
          <div className="border-t border-primary-800 pt-4 space-y-3 animate-fade-in">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-white truncate">
                {selectedArtist}{' '}
                <span className="text-primary-400 font-semibold tabular-nums">
                  · {artistRecords.length} {artistRecords.length === 1 ? 'record' : 'records'}
                </span>
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {artistRecords.map((record) => (
                <RecordCard
                  key={record.id}
                  record={record}
                  onClick={() => onSelectRecord?.(record)}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Format Mix — selectable format rows with Library-style drilldown */}
      <div className="grid grid-cols-1 gap-6">
        <div className="bg-primary-900 p-5 sm:p-6 rounded-2xl border border-primary-800 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-black text-white uppercase tracking-tighter">Format Mix</h3>
              <p className="text-[11px] text-primary-400 mt-0.5">Tap a format to browse matching records</p>
            </div>
            {selectedFormat && (
              <button
                type="button"
                onClick={() => setSelectedFormat(null)}
                className="min-h-[36px] px-2.5 py-1 rounded-lg bg-primary-950 border border-primary-700 text-primary-300 hover:text-white text-[11px] font-bold flex items-center gap-1 whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
          </div>

          <div className="space-y-2">
            {formatData.length === 0 ? (
              <p className="text-xs text-primary-500 text-center py-4">No records in collection yet.</p>
            ) : (
              formatData.map((f) => {
                const active = selectedFormat === f.name;
                return (
                  <button
                    key={f.name}
                    type="button"
                    onClick={() => handleToggleFormat(f.name)}
                    className={`w-full min-h-[44px] px-3 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-left transition-all active:scale-[0.99] ${
                      active
                        ? 'bg-primary-800/70 border-purple-400 shadow-md'
                        : 'bg-primary-950/60 border-primary-800/80 hover:border-primary-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {active ? (
                        <ChevronDown className="w-4 h-4 text-purple-300 flex-shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-primary-500 flex-shrink-0" />
                      )}
                      <span className="text-xs font-bold text-primary-100 uppercase tracking-wider truncate">
                        {f.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 flex-shrink-0">
                      <div className="w-24 sm:w-32 h-1.5 bg-primary-950 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${active ? 'bg-purple-400' : 'bg-primary-500'}`}
                          style={{
                            width: `${safeCollection.length > 0 ? (f.value / safeCollection.length) * 100 : 0}%`,
                          }}
                        />
                      </div>
                      <span className="text-xs font-black text-white w-7 text-right tabular-nums">{f.value}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {selectedFormat && (
            <div className="border-t border-primary-800 pt-4 space-y-3 animate-fade-in">
              <p className="text-xs font-bold text-white">
                {selectedFormat}{' '}
                <span className="text-primary-400 font-semibold tabular-nums">
                  · {formatRecords.length} {formatRecords.length === 1 ? 'record' : 'records'}
                </span>
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {formatRecords.map((record) => (
                  <RecordCard
                    key={record.id}
                    record={record}
                    onClick={() => onSelectRecord?.(record)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="bg-primary-900 p-5 sm:p-6 rounded-2xl border border-primary-800">
        <h3 className="text-base font-black text-white uppercase tracking-tighter mb-4">Timeline (Decades)</h3>
        {decadeData.length === 0 ? (
          <p className="text-xs text-primary-500 text-center py-2">No release years recorded.</p>
        ) : (
          <div className="flex flex-wrap gap-3 justify-center">
            {decadeData.map((d, i) => (
              <div key={d.name} className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-primary-500 tabular-nums">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: DECADE_COLORS[i % DECADE_COLORS.length] }} />
                {d.name} ({d.value})
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
