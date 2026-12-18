'use client';
import React, { useMemo, useState, useEffect } from 'react';
import { RecordItem } from '../types';
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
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

function normalizeFormatCategory(rawFormat: string): string {
  const format = rawFormat || 'Unknown';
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

  const [selectedArtist, setSelectedArtist] = useState<string | null>(null);
  const [selectedFormat, setSelectedFormat] = useState<string | null>(null);

  const realValue = sharedRealValue ?? localRealValue;

  useEffect(() => {
    const savedCurrency = localStorage.getItem('vinyl_currency') as 'USD' | 'GBP';
    if (savedCurrency === 'USD' || savedCurrency === 'GBP') {
      setCurrency(savedCurrency);
    }

    if (token && username && username !== 'Demo Collector' && !sharedRealValue) {
      loadRealValue(username, token);
    }
  }, [token, username, sharedRealValue]);

  const loadRealValue = async (user: string, tkn: string) => {
    setIsLoadingValue(true);
    try {
      const val = await fetchCollectionValue(user, tkn);
      if (val) setLocalRealValue(val);
    } catch {
      // Ignore transient collection value fetch errors
    } finally {
      setIsLoadingValue(false);
    }
  };

  const toggleCurrency = () => {
    triggerHaptic('selection');
    const newCurrency = currency === 'USD' ? 'GBP' : 'USD';
    setCurrency(newCurrency);
    localStorage.setItem('vinyl_currency', newCurrency);
  };

  const genreData = useMemo(() => {
    const counts: Record<string, number> = {};
    collection.forEach((item) => {
      const mainGenre = item.genre[0] || 'Unknown';
      counts[mainGenre] = (counts[mainGenre] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [collection]);

  const decadeData = useMemo(() => {
    const counts: Record<string, number> = {};
    collection.forEach((item) => {
      if (!item.year || item.year === 0) return;
      const decadeStart = Math.floor(item.year / 10) * 10;
      const label = `${decadeStart}'s`;
      counts[label] = (counts[label] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [collection]);

  const totalValueEstimate = useMemo(() => {
    if (realValue) return realValue.median;
    const sum = collection.reduce((acc, item) => acc + getEstimateData(item).median, 0);
    return sum;
  }, [collection, realValue]);

  const formatCurrencyValue = (amount: number) => {
    const sourceCurrency = realValue ? realValue.currency : 'USD';
    const converted = convertCurrency(amount, sourceCurrency, currency);
    return (currency === 'USD' ? '$' : '£') + converted.toLocaleString();
  };

  const topArtistsData = useMemo(() => {
    const counts: Record<string, number> = {};
    collection.forEach((item) => {
      counts[item.artist] = (counts[item.artist] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);
  }, [collection]);

  const formatData = useMemo(() => {
    const counts: Record<string, number> = {};
    collection.forEach((item) => {
      const category = normalizeFormatCategory(item.format || 'Unknown');
      counts[category] = (counts[category] || 0) + 1;
    });
    return Object.entries(counts)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [collection]);

  const artistRecords = useMemo(() => {
    if (!selectedArtist) return [];
    return collection.filter((item) => item.artist === selectedArtist);
  }, [collection, selectedArtist]);

  const formatRecords = useMemo(() => {
    if (!selectedFormat) return [];
    return collection.filter(
      (item) => normalizeFormatCategory(item.format || 'Unknown') === selectedFormat
    );
  }, [collection, selectedFormat]);

  const handleToggleArtist = (artistName: string) => {
    triggerHaptic('selection');
    setSelectedArtist((prev) => (prev === artistName ? null : artistName));
  };

  const handleToggleFormat = (formatName: string) => {
    triggerHaptic('selection');
    setSelectedFormat((prev) => (prev === formatName ? null : formatName));
  };

  return (
    <div className="p-4 sm:p-6 safe-area-px space-y-6 pb-24 animate-fade-in bg-primary-950">
      <div className="grid grid-cols-2 gap-4">
        <div className="bg-primary-900 p-5 rounded-2xl border border-primary-800 shadow-sm">
          <p className="text-primary-500 text-[10px] uppercase font-black tracking-widest">Collection Size</p>
          <p className="text-3xl font-black text-white mt-1 tabular-nums">{collection.length}</p>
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
              className="text-[9px] font-black uppercase tracking-widest bg-primary-800 hover:bg-primary-700 text-primary-300 px-2.5 py-1 rounded-lg border border-primary-700 transition-colors"
            >
              {currency}
            </button>
          </div>
        </div>
      </div>

      <div className="bg-primary-900 p-6 rounded-2xl border border-primary-800 flex flex-col items-center">
        <h3 className="text-base font-black text-white uppercase tracking-tighter mb-4">Genre Distribution</h3>
        <div className="h-64 w-full min-w-0 relative flex items-center justify-center">
          {genreData.length === 0 ? (
            <p className="text-xs text-primary-500">No genre data available yet.</p>
          ) : (
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={220}>
              <PieChart>
                <Pie data={genreData} cx="50%" cy="50%" innerRadius={65} outerRadius={85} paddingAngle={3} dataKey="value">
                  {genreData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={GENRE_COLORS[index % GENRE_COLORS.length]} strokeWidth={1} stroke="#110321" />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{ backgroundColor: '#20073b', borderColor: '#9333ea', color: '#fff', borderRadius: '12px', fontSize: '12px', fontWeight: 'bold' }}
                  itemStyle={{ color: '#fff' }}
                />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Top Artists — interactive chart bars & artist buttons with Library-style drilldown */}
      <div className="bg-primary-900 p-6 rounded-2xl border border-primary-800 space-y-4">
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

        <div className="h-64 w-full min-w-0 flex items-center justify-center">
          {topArtistsData.length === 0 ? (
            <p className="text-xs text-primary-500">No artist data available yet.</p>
          ) : (
            <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={220}>
              <BarChart data={topArtistsData} layout="vertical" margin={{ left: 20, right: 30 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#3b0764" horizontal={false} />
                <XAxis type="number" hide />
                <YAxis
                  dataKey="name"
                  type="category"
                  stroke="#c084fc"
                  fontSize={10}
                  fontWeight="bold"
                  width={80}
                />
                <Tooltip
                  cursor={{ fill: '#9333ea', opacity: 0.15 }}
                  contentStyle={{ backgroundColor: '#20073b', borderColor: '#9333ea', color: '#fff', borderRadius: '12px', fontSize: '12px', fontWeight: 'bold' }}
                  itemStyle={{ color: '#fff' }}
                />
                <Bar
                  dataKey="value"
                  radius={[0, 4, 4, 0]}
                  barSize={20}
                  className="cursor-pointer"
                  onClick={(entry) => {
                    const name = (entry as unknown as { name?: string })?.name;
                    if (name) handleToggleArtist(name);
                  }}
                >
                  {topArtistsData.map((entry) => {
                    const isSelected = selectedArtist === entry.name;
                    const isDimmed = Boolean(selectedArtist && !isSelected);
                    return (
                      <Cell
                        key={entry.name}
                        fill={isSelected ? '#e879f9' : isDimmed ? '#581c87' : '#a855f7'}
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {topArtistsData.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {topArtistsData.map((artist) => {
              const active = selectedArtist === artist.name;
              return (
                <button
                  key={artist.name}
                  type="button"
                  onClick={() => handleToggleArtist(artist.name)}
                  className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-bold transition-all active:scale-95 flex items-center gap-2 whitespace-nowrap ${
                    active
                      ? 'bg-primary-600 border-purple-400 text-white shadow-md'
                      : 'bg-primary-950 border-primary-800 text-primary-200 hover:border-primary-600'
                  }`}
                >
                  <span className="truncate max-w-[160px]">{artist.name}</span>
                  <span className="text-[11px] opacity-75 tabular-nums">· {artist.value}</span>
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
        <div className="bg-primary-900 p-6 rounded-2xl border border-primary-800 space-y-4">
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
                          style={{ width: `${collection.length > 0 ? (f.value / collection.length) * 100 : 0}%` }}
                        ></div>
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

      <div className="bg-primary-900 p-6 rounded-2xl border border-primary-800">
        <h3 className="text-base font-black text-white uppercase tracking-tighter mb-4">Timeline (Decades)</h3>
        {decadeData.length === 0 ? (
          <p className="text-xs text-primary-500 text-center py-2">No release years recorded.</p>
        ) : (
          <div className="flex flex-wrap gap-3 justify-center">
            {decadeData.map((d, i) => (
              <div key={d.name} className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-primary-500 tabular-nums">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: DECADE_COLORS[i % DECADE_COLORS.length] }}></span>
                {d.name} ({d.value})
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
