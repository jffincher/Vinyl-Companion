import React, { useState, useMemo } from 'react';
import { Capacitor } from '@capacitor/core';
import { RecordItem } from '../types';
import { Download, Filter, X, Disc3, LayoutGrid } from 'lucide-react';
import { triggerHaptic } from '../services/haptics';

interface ReportsViewProps {
  collection: RecordItem[];
  onOpenCollage?: () => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({ collection, onOpenCollage }) => {
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [vinylOnly, setVinylOnly] = useState(false);
  const [pictureDiscsOnly, setPictureDiscsOnly] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});

  const allGenres = useMemo(() => {
    const genres = new Set<string>();
    collection.forEach(item => {
      item.genre.forEach(g => genres.add(g));
    });
    return Array.from(genres).sort();
  }, [collection]);

  const filteredGenres = useMemo(() => {
    return allGenres.filter(genre => 
      genre.toLowerCase().includes(searchTerm.toLowerCase())
    );
  }, [allGenres, searchTerm]);

  const filteredCollection = useMemo(() => {
    let result = collection;

    if (selectedGenres.length > 0) {
      result = result.filter(item => 
        item.genre.some(g => selectedGenres.includes(g))
      );
    }

    if (pictureDiscsOnly) {
      result = result.filter(item => 
        item.format && item.format.toLowerCase().includes('picture disc')
      );
    } else if (vinylOnly) {
      result = result.filter(item => {
        const fmt = (item.format || '').toLowerCase();
        const isVinyl = fmt.includes('vinyl') || fmt.includes('lp') || fmt.includes('7"') || fmt.includes('12"') || fmt.includes('10"');
        const isDigitalOrCD = fmt.includes('cd') || fmt.includes('file') || fmt.includes('digital') || fmt.includes('memory stick');
        return isVinyl && !isDigitalOrCD;
      });
    }

    return result;
  }, [collection, selectedGenres, vinylOnly, pictureDiscsOnly]);

  const toggleGenre = (genre: string) => {
    triggerHaptic('light');
    setSelectedGenres(prev => 
      prev.includes(genre)
        ? prev.filter(g => g !== genre)
        : [...prev, genre]
    );
  };

  const clearAllFilters = () => {
    triggerHaptic('light');
    setSelectedGenres([]);
    setVinylOnly(false);
    setPictureDiscsOnly(false);
  };

  const handleExportCSV = async () => {
    if (filteredCollection.length === 0) return;
    triggerHaptic('medium');

    const headers = ['Title', 'Artist', 'Format', 'Year', 'Genre', 'Styles', 'Added Date'];
    const csvContent = [
      headers.join(','),
      ...filteredCollection.map(item => [
        `"${item.title.replace(/"/g, '""')}"`,
        `"${item.artist.replace(/"/g, '""')}"`,
        `"${item.format.replace(/"/g, '""')}"`,
        item.year,
        `"${item.genre.join('; ')}"`,
        `"${item.styles.join('; ')}"`,
        item.addedDate
      ].join(','))
    ].join('\n');

    const fileName = `collection_export_${new Date().toISOString().split('T')[0]}.csv`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });

    if (Capacitor.isNativePlatform() && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        const file = new File([blob], fileName, { type: 'text/csv' });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: 'Vinyl Companion Collection Export',
          });
          return;
        }
      } catch {
        // Fall through to standard anchor download if share cancelled or unsupported
      }
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', fileName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  return (
    <div className="bg-primary-950 text-primary-100 p-4 sm:p-6 safe-area-px space-y-4 animate-fade-in pb-24">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h2 className="text-2xl font-black text-white tracking-tighter">Reports & Export</h2>
        <div className="flex items-center gap-2">
          {onOpenCollage && (
            <button
              onClick={() => {
                triggerHaptic('light');
                onOpenCollage();
              }}
              className="flex items-center gap-1.5 bg-primary-900 hover:bg-primary-800 border border-primary-700 text-primary-200 px-3 py-2 rounded-xl font-bold transition-all active:scale-95 whitespace-nowrap"
            >
              <LayoutGrid className="h-4 w-4 text-purple-400" />
              <span className="uppercase tracking-widest text-[11px]">Collage</span>
            </button>
          )}
          <button 
            onClick={handleExportCSV}
            disabled={filteredCollection.length === 0}
            className="flex items-center gap-2 bg-primary-600 hover:bg-primary-500 text-white px-4 py-2 rounded-xl font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-primary-900/20 active:scale-95 whitespace-nowrap"
          >
            <Download className="h-4 w-4" />
            <span className="uppercase tracking-widest text-xs">Export CSV</span>
          </button>
        </div>
      </div>

      <div className="bg-primary-900/50 rounded-2xl p-4 border border-primary-800 space-y-4">
        <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
                <Filter className="h-4 w-4 text-primary-400" />
                <h3 className="text-sm font-black uppercase tracking-widest text-primary-300">Filters</h3>
            </div>
            <div className="flex items-center gap-2">
                <button 
                    onClick={() => {
                        triggerHaptic('light');
                        setPictureDiscsOnly(!pictureDiscsOnly);
                        if (!pictureDiscsOnly) setVinylOnly(false);
                    }}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all border ${
                        pictureDiscsOnly 
                            ? 'bg-purple-600 border-purple-400 text-white shadow-lg shadow-purple-600/30' 
                            : 'bg-primary-950 border-primary-800 text-primary-400 hover:border-primary-700'
                    }`}
                >
                    <Disc3 className="h-3 w-3" />
                    Picture Discs
                </button>
                <button 
                    onClick={() => {
                        triggerHaptic('light');
                        setVinylOnly(!vinylOnly);
                        if (!vinylOnly) setPictureDiscsOnly(false);
                    }}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all border ${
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
            <label className="block text-[10px] font-black text-primary-500 uppercase tracking-widest ml-1">Filter by Genre</label>
            <input 
                type="text" 
                placeholder="Search genres..." 
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-primary-950 border border-primary-800 rounded-xl px-3 py-2 text-sm text-primary-100 placeholder-primary-700 focus:outline-none focus:border-primary-600 transition-colors"
            />
        </div>

        <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto no-scrollbar p-1">
            {filteredGenres.map(genre => (
                <button
                    key={genre}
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
                <p className="text-xs text-primary-600 italic w-full text-center py-2">No genres found matching "{searchTerm}"</p>
            )}
        </div>

        {(selectedGenres.length > 0 || vinylOnly || pictureDiscsOnly) && (
            <div className="flex items-center justify-between pt-2 border-t border-primary-800/50">
                <div className="flex gap-3 text-xs text-primary-400">
                    {selectedGenres.length > 0 && (
                        <span>Genres: <span className="text-white font-bold">{selectedGenres.length}</span></span>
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
        <div className="p-3 border-b border-primary-800/50 flex justify-between items-center bg-primary-900/50">
            <span className="text-xs font-black uppercase tracking-widest text-primary-400">
                {filteredCollection.length} Records Found
            </span>
        </div>
        <div className="p-2 space-y-2">
            {filteredCollection.map(item => (
                <div key={item.id} className="flex items-center gap-3 p-2 rounded-xl hover:bg-primary-800/30 transition-colors border border-transparent hover:border-primary-700/30 group">
                    <div className="w-10 h-10 rounded-lg bg-primary-800 overflow-hidden flex-shrink-0 relative flex items-center justify-center">
                         {item.coverImage && !failedImages[item.id] ? (
                            <img
                              src={item.coverImage}
                              alt={item.title}
                              referrerPolicy="no-referrer"
                              onError={() => setFailedImages(prev => ({ ...prev, [item.id]: true }))}
                              className="w-full h-full object-cover"
                              loading="lazy"
                            />
                        ) : (
                            <Disc3 className="w-5 h-5 text-primary-500/70" />
                        )}
                    </div>
                    <div className="flex-1 min-w-0">
                        <h4 className="text-sm font-bold text-white truncate">{item.title}</h4>
                        <p className="text-xs text-primary-400 truncate">{item.artist}</p>
                    </div>
                    <div className="text-right">
                        <span className="text-[10px] font-mono text-primary-500 bg-primary-900/50 px-1.5 py-0.5 rounded border border-primary-800">
                            {item.year || 'N/A'}
                        </span>
                    </div>
                </div>
            ))}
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
