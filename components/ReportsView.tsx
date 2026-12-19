'use client';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { RecordItem } from '../types';
import { Download, Filter, X, Disc3, LayoutGrid, Check } from 'lucide-react';
import { triggerHaptic } from '../services/haptics';
import { downloadCsvFile } from '../lib/safeDownload';

interface ReportsViewProps {
  collection: RecordItem[];
  onOpenCollage?: () => void;
}

const INITIAL_VISIBLE_COUNT = 50;
const LOAD_MORE_STEP = 50;

export const ReportsView: React.FC<ReportsViewProps> = ({ collection, onOpenCollage }) => {
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [vinylOnly, setVinylOnly] = useState(false);
  const [pictureDiscsOnly, setPictureDiscsOnly] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_COUNT);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        window.clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  const showExportStatus = (msg: string) => {
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    setExportStatus(msg);
    statusTimerRef.current = window.setTimeout(() => {
      setExportStatus(null);
      statusTimerRef.current = null;
    }, 4500);
  };

  const safeCollection = useMemo(() => {
    if (!Array.isArray(collection)) return [];
    return collection.filter((item): item is RecordItem => Boolean(item && typeof item === 'object'));
  }, [collection]);

  const allGenres = useMemo(() => {
    const genres = new Set<string>();
    safeCollection.forEach((item) => {
      if (Array.isArray(item.genre)) {
        item.genre.forEach((g) => {
          if (typeof g === 'string' && g.trim()) {
            genres.add(g);
          }
        });
      }
    });
    return Array.from(genres).sort((a, b) => a.localeCompare(b));
  }, [safeCollection]);

  const filteredGenres = useMemo(() => {
    const q = searchTerm.toLowerCase();
    return allGenres.filter((genre) => genre.toLowerCase().includes(q));
  }, [allGenres, searchTerm]);

  const filteredCollection = useMemo(() => {
    let result = safeCollection;

    if (selectedGenres.length > 0) {
      result = result.filter(
        (item) =>
          Array.isArray(item.genre) && item.genre.some((g) => typeof g === 'string' && selectedGenres.includes(g))
      );
    }

    if (pictureDiscsOnly) {
      result = result.filter(
        (item) => typeof item.format === 'string' && item.format.toLowerCase().includes('picture disc')
      );
    } else if (vinylOnly) {
      result = result.filter((item) => {
        const fmt = (typeof item.format === 'string' ? item.format : '').toLowerCase();
        const isVinyl =
          fmt.includes('vinyl') ||
          fmt.includes('lp') ||
          fmt.includes('7"') ||
          fmt.includes('12"') ||
          fmt.includes('10"');
        const isDigitalOrCD =
          fmt.includes('cd') ||
          fmt.includes('file') ||
          fmt.includes('digital') ||
          fmt.includes('memory stick');
        return isVinyl && !isDigitalOrCD;
      });
    }

    return result;
  }, [safeCollection, selectedGenres, vinylOnly, pictureDiscsOnly]);

  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  }, [selectedGenres, vinylOnly, pictureDiscsOnly, safeCollection.length]);

  const visibleRecords = useMemo(
    () => filteredCollection.slice(0, visibleCount),
    [filteredCollection, visibleCount]
  );

  const toggleGenre = (genre: string) => {
    triggerHaptic('light');
    setSelectedGenres((prev) =>
      prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre]
    );
  };

  const clearAllFilters = () => {
    triggerHaptic('light');
    setSelectedGenres([]);
    setVinylOnly(false);
    setPictureDiscsOnly(false);
  };

  const escapeCsvCell = (value: unknown) => {
    const str = String(value ?? '');
    return `"${str.replace(/"/g, '""')}"`;
  };

  const handleExportCSV = async () => {
    if (filteredCollection.length === 0) return;
    triggerHaptic('medium');

    const headers = ['Title', 'Artist', 'Format', 'Year', 'Genre', 'Styles', 'Added Date'];
    const csvContent = [
      headers.join(','),
      ...filteredCollection.map((item) =>
        [
          escapeCsvCell(item.title),
          escapeCsvCell(item.artist),
          escapeCsvCell(item.format),
          item.year || '',
          escapeCsvCell(Array.isArray(item.genre) ? item.genre.join('; ') : ''),
          escapeCsvCell(Array.isArray(item.styles) ? item.styles.join('; ') : ''),
          escapeCsvCell(item.addedDate),
        ].join(',')
      ),
    ].join('\n');

    const fileName = `collection_export_${new Date().toISOString().split('T')[0]}.csv`;
    const result = await downloadCsvFile(
      csvContent,
      fileName,
      'Vinyl Companion Collection Export'
    );

    if (result === 'shared') {
      triggerHaptic('success');
      showExportStatus(`Exported ${filteredCollection.length} records (${fileName}).`);
    } else if (result === 'downloaded') {
      triggerHaptic('success');
      showExportStatus(`Downloaded ${fileName} (${filteredCollection.length} records).`);
    } else if (result === 'cancelled') {
      showExportStatus('Export cancelled.');
    } else {
      showExportStatus('Could not export CSV on this browser. Please try again in Safari.');
    }
  };

  return (
    <div className="bg-primary-950 text-primary-100 p-4 sm:p-6 safe-area-px space-y-4 animate-fade-in pb-24">
      {exportStatus && (
        <div className="bg-primary-900 border border-purple-500/50 text-purple-100 text-xs font-bold px-4 py-2.5 rounded-2xl shadow-lg flex items-center justify-between gap-2 animate-fade-in">
          <div className="flex items-center gap-2 min-w-0">
            <Check className="w-4 h-4 text-green-400 flex-shrink-0" />
            <span className="truncate">{exportStatus}</span>
          </div>
          <button
            type="button"
            onClick={() => setExportStatus(null)}
            className="text-primary-400 hover:text-white p-1"
            aria-label="Dismiss status"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h2 className="text-2xl font-black text-white tracking-tighter">Reports &amp; Export</h2>
        <div className="flex items-center gap-2">
          {onOpenCollage && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                onOpenCollage();
              }}
              className="flex items-center gap-1.5 bg-primary-900 hover:bg-primary-800 border border-primary-700 text-primary-200 px-3 py-2 rounded-xl font-bold transition-all active:scale-95 whitespace-nowrap min-h-[40px]"
            >
              <LayoutGrid className="h-4 w-4 text-purple-400" />
              <span className="uppercase tracking-widest text-[11px]">Collage</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCSV}
            disabled={filteredCollection.length === 0}
            className="flex items-center gap-2 bg-primary-600 hover:bg-primary-500 text-white px-4 py-2 rounded-xl font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-primary-900/20 active:scale-95 whitespace-nowrap min-h-[40px]"
          >
            <Download className="h-4 w-4" />
            <span className="uppercase tracking-widest text-xs">Export CSV</span>
          </button>
        </div>
      </div>

      <div className="bg-primary-900/50 rounded-2xl p-4 border border-primary-800 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-primary-400" />
            <h3 className="text-sm font-black uppercase tracking-widest text-primary-300">Filters</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                const next = !pictureDiscsOnly;
                setPictureDiscsOnly(next);
                if (next) setVinylOnly(false);
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all border min-h-[36px] ${
                pictureDiscsOnly
                  ? 'bg-purple-600 border-purple-400 text-white shadow-lg shadow-purple-600/30'
                  : 'bg-primary-950 border-primary-800 text-primary-400 hover:border-primary-700'
              }`}
            >
              <Disc3 className="h-3 w-3" />
              Picture Discs
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                const next = !vinylOnly;
                setVinylOnly(next);
                if (next) setPictureDiscsOnly(false);
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all border min-h-[36px] ${
                vinylOnly
                  ? 'bg-primary-600 border-primary-500 text-white shadow-lg shadow-primary-600/20'
                  : 'bg-primary-950 border-primary-800 text-primary-500 hover:border-primary-700'
              }`}
            >
              <Disc3 className="h-3 w-3" />
              Vinyl Only
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <label className="block text-[10px] font-black text-primary-500 uppercase tracking-widest ml-1">
            Filter by Genre
          </label>
          <input
            type="text"
            placeholder="Search genres..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-primary-950 border border-primary-800 rounded-xl px-3 py-2 text-sm text-primary-100 placeholder-primary-700 focus:outline-none focus:border-primary-600 transition-colors"
          />
        </div>

        <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto no-scrollbar p-1">
          {filteredGenres.map((genre) => (
            <button
              key={genre}
              type="button"
              onClick={() => toggleGenre(genre)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                selectedGenres.includes(genre)
                  ? 'bg-primary-500 text-white border-primary-400 shadow-md shadow-primary-500/20'
                  : 'bg-primary-900 text-primary-400 border-primary-800 hover:border-primary-600 hover:text-primary-200'
              }`}
            >
              {genre}
            </button>
          ))}
          {filteredGenres.length === 0 && (
            <p className="text-xs text-primary-600 italic w-full text-center py-2">
              No genres found matching &ldquo;{searchTerm}&rdquo;
            </p>
          )}
        </div>

        {(selectedGenres.length > 0 || vinylOnly || pictureDiscsOnly) && (
          <div className="flex items-center justify-between pt-2 border-t border-primary-800/50">
            <div className="flex flex-wrap gap-3 text-xs text-primary-400">
              {selectedGenres.length > 0 && (
                <span>
                  Genres: <span className="text-white font-bold">{selectedGenres.length}</span>
                </span>
              )}
              {pictureDiscsOnly && (
                <span className="flex items-center gap-1 text-purple-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-purple-400"></span>
                  Picture Discs
                </span>
              )}
              {vinylOnly && (
                <span className="flex items-center gap-1 text-primary-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary-500"></span>
                  Vinyl Only
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={clearAllFilters}
              className="text-[10px] uppercase font-bold text-primary-500 hover:text-primary-300 flex items-center gap-1"
            >
              <X className="h-3 w-3" />
              Clear All
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-col bg-primary-900/30 rounded-2xl border border-primary-800/50">
        <div className="p-3 border-b border-primary-800/50 flex flex-wrap justify-between items-center gap-2 bg-primary-900/50">
          <span className="text-xs font-black uppercase tracking-widest text-primary-400">
            {filteredCollection.length} Records Found
          </span>
          {filteredCollection.length > visibleRecords.length && (
            <span className="text-[10px] font-bold text-primary-500">
              Showing {visibleRecords.length} of {filteredCollection.length} (Export CSV includes all)
            </span>
          )}
        </div>
        <div className="p-2 space-y-2">
          {visibleRecords.map((item, idx) => (
            <div
              key={`${item.id}-${idx}`}
              className="flex items-center gap-3 p-2 rounded-xl hover:bg-primary-800/30 transition-colors border border-transparent hover:border-primary-700/30 group"
            >
              <div className="w-10 h-10 rounded-lg bg-primary-800 overflow-hidden flex-shrink-0 relative flex items-center justify-center">
                {item.coverImage && !failedImages[item.id] ? (
                  <img
                    src={item.coverImage}
                    alt={item.title || 'Record cover'}
                    referrerPolicy="no-referrer"
                    onError={() => setFailedImages((prev) => ({ ...prev, [item.id]: true }))}
                    className="w-full h-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <Disc3 className="w-5 h-5 text-primary-500/70" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <h4 className="text-sm font-bold text-white truncate">
                  {item.title || 'Untitled Release'}
                </h4>
                <p className="text-xs text-primary-400 truncate">
                  {item.artist || 'Unknown Artist'}
                </p>
              </div>
              <div className="text-right flex-shrink-0">
                <span className="text-[10px] font-mono text-primary-500 bg-primary-900/50 px-1.5 py-0.5 rounded border border-primary-800">
                  {item.year || 'N/A'}
                </span>
              </div>
            </div>
          ))}

          {filteredCollection.length > visibleRecords.length && (
            <div className="flex flex-col sm:flex-row gap-2 pt-2 px-1 pb-1">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setVisibleCount((prev) => prev + LOAD_MORE_STEP);
                }}
                className="flex-1 min-h-[42px] py-2.5 rounded-xl bg-primary-900 hover:bg-primary-800 border border-primary-700 text-xs font-black uppercase tracking-widest text-primary-200 transition-colors"
              >
                Show {Math.min(LOAD_MORE_STEP, filteredCollection.length - visibleRecords.length)} More
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setVisibleCount(filteredCollection.length);
                }}
                className="sm:w-auto min-h-[42px] px-4 py-2.5 rounded-xl bg-primary-950 hover:bg-primary-900 border border-primary-800 text-xs font-bold uppercase tracking-wider text-primary-400 hover:text-primary-200 transition-colors"
              >
                Show All ({filteredCollection.length})
              </button>
            </div>
          )}

          {filteredCollection.length === 0 && (
            <div className="flex flex-col items-center justify-center py-12 text-primary-600 space-y-2 opacity-50">
              <Filter className="h-8 w-8" />
              <p className="text-xs font-bold uppercase tracking-widest">No records match filters</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
