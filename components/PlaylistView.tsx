'use client';
import React, { useState, useMemo } from 'react';
import { RecordItem, MixTrack } from '../types';
import { generatePlaylist, generateDJSet } from '../services/geminiService';
import { fetchReleaseDetails, parseDurationToSeconds } from '../services/discogsService';
import { triggerHaptic } from '../services/haptics';
import { safeSetStorageItem } from '../lib/safeStorage';
import { 
  VinylFormatFilter, 
  is7InchRecord, 
  is12InchRecord, 
  getFormatCounts 
} from '../services/formatUtils';
import { RecordCard } from './RecordCard';
import { Clock, Sliders, Zap, Music, Disc3 } from 'lucide-react';

type MixerMode = 'PLAYLIST' | 'DJ_SET';

export const PlaylistView: React.FC<{ 
  collection: RecordItem[];
  updateCollection?: (collection: RecordItem[]) => void;
  apiToken?: string;
  onSelectRecord?: (record: RecordItem) => void;
}> = ({ collection, updateCollection, apiToken, onSelectRecord }) => {
  const [mode, setMode] = useState<MixerMode>('PLAYLIST');
  const [formatFilter, setFormatFilter] = useState<VinylFormatFilter>('ALL');
  const [genre, setGenre] = useState('');
  const [vibe, setVibe] = useState('');
  const [trackCount, setTrackCount] = useState(5);
  const [setMinutes, setSetMinutes] = useState(60);
  const [similarity, setSimilarity] = useState(70);
  const [isGenerating, setIsGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState('Gemini is analyzing your collection data');
  const [currentPlaylist, setCurrentPlaylist] = useState<{ 
    name: string; 
    description: string; 
    tracks: MixTrack[]; 
    estimatedTotalTime?: number;
    formatFilter?: VinylFormatFilter;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { all: allCount, sevenInch: sevenInchCount, twelveInch: twelveInchCount } = useMemo(() => {
    return getFormatCounts(collection);
  }, [collection]);

  const currentEligibleCount = useMemo(() => {
    if (formatFilter === '7_INCH') return sevenInchCount;
    if (formatFilter === '12_INCH') return twelveInchCount;
    return allCount;
  }, [formatFilter, sevenInchCount, twelveInchCount, allCount]);

  const quickVibes = [
    { label: 'Late Night', vibe: 'Dim lights, smooth transitions, mellow energy', genre: 'Jazz' },
    { label: 'Morning Coffee', vibe: 'Acoustic, warm, uplifting, gentle flow', genre: 'Folk' },
    { label: 'Party Starter', vibe: 'High energy, danceable, classic anthems', genre: 'Electronic' },
    { label: 'Deep Focus', vibe: 'Instrumental, ambient, minimal distractions', genre: 'Ambient' },
  ];

  const handleQuickVibe = (v: typeof quickVibes[0]) => {
    triggerHaptic('light');
    setGenre(v.genre);
    setVibe(v.vibe);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    triggerHaptic('medium');
    if (collection.length === 0) {
        setError("Your library is empty. Sync your Discogs account first.");
        return;
    }

    // Filter candidate pool strictly by chosen format
    const formatFilteredCollection = collection.filter(r => {
      const f = r.format || '';
      const lower = f.toLowerCase();
      // Exclude non-vinyl media
      if (lower.includes('cd') || lower.includes('cassette') || lower.includes('digital') || lower.includes('dvd')) {
        return false;
      }
      if (formatFilter === '7_INCH') return is7InchRecord(f);
      if (formatFilter === '12_INCH') return is12InchRecord(f);
      return true;
    });

    if (formatFilteredCollection.length === 0) {
      const formatLabel = formatFilter === '7_INCH' ? '7" Singles' : '12" Records';
      setError(`No records matching ${formatLabel} found in your library. Select "All Formats (incl. LP)" or add more records.`);
      return;
    }

    setIsGenerating(true);
    setError(null);

    const initialStatus = formatFilter === '7_INCH'
      ? (mode === 'PLAYLIST' ? 'Gemini is curating 7" singles...' : 'Analyzing 7" track lengths...')
      : formatFilter === '12_INCH'
      ? (mode === 'PLAYLIST' ? 'Gemini is curating 12" records...' : 'Analyzing 12" track lengths...')
      : (mode === 'PLAYLIST' ? 'Gemini is analyzing all formats (incl. LP)...' : 'Analyzing track lengths...');

    setStatusMessage(initialStatus);

    try {
      if (mode === 'PLAYLIST') {
        const effectiveTrackCount = Math.min(trackCount, Math.max(1, formatFilteredCollection.length));
        const result = await generatePlaylist(
          formatFilteredCollection, 
          genre || "Mixed", 
          vibe || "Good energy", 
          effectiveTrackCount,
          formatFilter
        );
        setCurrentPlaylist({
          ...result,
          formatFilter
        });
        triggerHaptic('success');
      } else {
        // DJ SET MODE - Fetch actual durations for a pool of records
        const genreFiltered = formatFilteredCollection.filter(r => 
          (Array.isArray(r.genre) && r.genre.some(g => g.toLowerCase().includes(genre.toLowerCase()))) ||
          (Array.isArray(r.styles) && r.styles.some(s => s.toLowerCase().includes(genre.toLowerCase())))
        );
        
        // Take a focused pool of up to 15 records so DJ Set generation stays fast
        const poolSource = genreFiltered.length >= 3 ? genreFiltered : formatFilteredCollection;
        const shuffled = [...poolSource].sort(() => 0.5 - Math.random());
        const pool = shuffled.length > 15 ? shuffled.slice(0, 15) : shuffled;

        const missing = pool.filter((r) => !r.totalDurationSeconds).slice(0, 8);
        const enrichedById = new Map<number, RecordItem>();

        setStatusMessage(
          missing.length > 0
            ? `Checking track lengths (${missing.length} records)...`
            : 'Curating the perfect sequence...'
        );

        const CONCURRENCY = 4;
        for (let i = 0; i < missing.length; i += CONCURRENCY) {
          const batch = missing.slice(i, i + CONCURRENCY);
          await Promise.all(
            batch.map(async (record) => {
              try {
                const details = await fetchReleaseDetails(record.releaseId, apiToken);
                if (details && Array.isArray(details.tracklist)) {
                  const totalSeconds = details.tracklist.reduce((acc: number, track: { duration?: string }) => {
                    return acc + parseDurationToSeconds(track.duration || '');
                  }, 0);
                  enrichedById.set(record.id, {
                    ...record,
                    totalDurationSeconds: totalSeconds,
                    tracklist: details.tracklist,
                  });
                }
              } catch {
                // Skip duration fetch errors; server will estimate length
              }
            })
          );
        }

        const updatedPool = pool.map((record) => enrichedById.get(record.id) || record);

        // Update main collection cache if any new tracklists were loaded
        if (updateCollection && enrichedById.size > 0) {
          const newCollection = collection.map((r) => enrichedById.get(r.id) || r);
          updateCollection(newCollection);
          safeSetStorageItem('vinyl_collection_cache', JSON.stringify(newCollection));
        }

        setStatusMessage('Curating the perfect sequence...');
        const result = await generateDJSet(updatedPool, genre || "Mixed", setMinutes, similarity, formatFilter);
        setCurrentPlaylist({
          ...result,
          formatFilter
        });
        triggerHaptic('success');
      }
    } catch (err: any) {
      setError(err.message || "Something went wrong while mixing.");
    } finally {
      setIsGenerating(false);
    }
  };

  const resetMixer = () => {
    setCurrentPlaylist(null);
    setError(null);
  };

  if (isGenerating) {
    return (
      <div className="p-4 h-full flex flex-col items-center justify-center bg-primary-950 animate-fade-in">
        <div className="relative mb-8">
            <div className="w-24 h-24 rounded-full border-4 border-primary-500/20 border-t-primary-500 animate-spin"></div>
            <div className="absolute inset-0 flex items-center justify-center">
                <div className="w-12 h-12 bg-primary-500 rounded-full animate-pulse opacity-50"></div>
            </div>
        </div>
        <h3 className="text-white font-black uppercase text-xl tracking-tighter mb-2">Curating Mix...</h3>
        <p className="text-primary-500 text-xs font-bold uppercase tracking-widest text-center max-w-[240px]">{statusMessage}</p>
      </div>
    );
  }

  if (currentPlaylist) {
    return (
      <div className="p-4 pb-24 animate-fade-in space-y-6">
        <div className="flex justify-between items-start">
            <button 
                onClick={resetMixer}
                className="bg-primary-900 text-primary-400 p-2 rounded-xl border border-primary-800 active:scale-95 transition-all"
                aria-label="Back to mixer configuration"
            >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M9.707 16.707a1 1 0 01-1.414 0l-6-6a1 1 0 010-1.414l6-6a1 1 0 011.414 1.414L5.414 9H17a1 1 0 110 2H5.414l4.293 4.293a1 1 0 010 1.414z" clipRule="evenodd" />
                </svg>
            </button>
            <div className="text-right">
                <div className="flex items-center justify-end gap-1.5 mb-1 flex-wrap">
                  <span className="bg-primary-900/90 text-primary-300 px-2 py-0.5 rounded-md border border-primary-700/80 text-[9px] font-black uppercase tracking-wider">
                    {currentPlaylist.formatFilter === '7_INCH' 
                      ? '7" Singles Only' 
                      : currentPlaylist.formatFilter === '12_INCH' 
                      ? '12" Only' 
                      : 'All Formats (incl. LP)'}
                  </span>
                  <span className="text-primary-400 text-[10px] font-black uppercase tracking-widest">
                    {currentPlaylist.estimatedTotalTime ? `DJ Set (${currentPlaylist.estimatedTotalTime}m)` : 'AI Mix'}
                  </span>
                </div>
                <h2 className="text-2xl font-black text-white tracking-tighter uppercase leading-none">{currentPlaylist.name}</h2>
            </div>
        </div>

        <div className="bg-primary-900/50 border border-primary-800 p-5 rounded-3xl relative overflow-hidden">
            <div className="absolute -top-4 -right-4 opacity-5">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-24 w-24" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141 4.32-1.38 9.841-.719 13.44 1.5.42.3.6.84.301 1.32zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/>
                </svg>
            </div>
            <p className="text-primary-400 text-sm leading-relaxed italic relative z-10">"{currentPlaylist.description}"</p>
        </div>

        <div className="space-y-4">
            <div className="flex justify-between items-center ml-1">
              <h3 className="text-[10px] font-black text-primary-500 uppercase tracking-widest">Tracklist Sequence & Timeline</h3>
              <span className="text-[9px] font-bold text-primary-600 uppercase">
                {currentPlaylist.tracks.length} {currentPlaylist.tracks.length === 1 ? 'track' : 'tracks'}
              </span>
            </div>
            <div className="space-y-0">
                {(() => {
                  let cumulativeSeconds = 0;
                  return currentPlaylist.tracks.map((mixTrack, index) => {
                    const startTime = cumulativeSeconds;
                    
                    // Try to parse track duration if available, otherwise use a format-aware estimate
                    let duration = mixTrack.trackDuration
                      ? parseDurationToSeconds(mixTrack.trackDuration)
                      : 0;
                    if (duration <= 0) {
                      duration = currentPlaylist.formatFilter === '7_INCH' ? 210 : currentPlaylist.formatFilter === '12_INCH' ? 360 : 300;
                    }
                    
                    cumulativeSeconds += duration;
                    
                    const formatTime = (totalSeconds: number) => {
                      const rounded = Math.max(0, Math.round(totalSeconds));
                      const h = Math.floor(rounded / 3600);
                      const m = Math.floor((rounded % 3600) / 60);
                      const s = rounded % 60;
                      if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
                      return `${m}:${s.toString().padStart(2, '0')}`;
                    };

                    return (
                      <div key={`${mixTrack.record.id}-${index}`} className="flex gap-4 group relative">
                          {/* Timeline Column */}
                          <div className="flex flex-col items-center w-12 flex-shrink-0">
                              <div className="bg-primary-900 text-primary-400 text-[9px] font-black px-1.5 py-1 rounded-md border border-primary-800 z-10">
                                  {formatTime(startTime)}
                              </div>
                              {index < currentPlaylist.tracks.length - 1 && (
                                <div className="w-0.5 flex-1 bg-gradient-to-b from-primary-800 to-transparent my-1"></div>
                              )}
                          </div>

                          {/* Content Column */}
                          <div className="flex-1 pb-6">
                              <RecordCard 
                                record={mixTrack.record} 
                                trackTitle={mixTrack.trackTitle}
                                trackPosition={mixTrack.trackPosition}
                                onClick={() => onSelectRecord?.(mixTrack.record)} 
                              />
                              
                              <div className="mt-1 ml-1 flex items-center gap-2">
                                <span className="text-[9px] font-bold text-primary-600 uppercase tracking-tighter">
                                  {mixTrack.trackDuration ? `Track Duration: ${mixTrack.trackDuration}` : `Est. Duration: ${formatTime(duration)}`}
                                </span>
                                {index === currentPlaylist.tracks.length - 1 && (
                                  <span className="text-[9px] font-black text-primary-400 uppercase tracking-widest bg-primary-900/50 px-2 py-0.5 rounded border border-primary-800">
                                    Ends at {formatTime(cumulativeSeconds)}
                                  </span>
                                )}
                              </div>
                          </div>
                      </div>
                    );
                  });
                })()}
            </div>
        </div>

        <button 
            onClick={() => {
              triggerHaptic('light');
              resetMixer();
            }}
            className="w-full bg-primary-900 border border-primary-800 text-white font-black py-4 rounded-2xl uppercase tracking-widest text-xs hover:bg-primary-800 transition-colors active:scale-[0.98]"
        >
            Create New Mix
        </button>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 safe-area-px pb-24 max-w-2xl mx-auto animate-fade-in h-full flex flex-col">
        <div className="mb-8 text-center">
            <div className="w-16 h-16 bg-primary-900/20 rounded-3xl flex items-center justify-center mx-auto mb-5 border border-primary-500/30">
                <Music className="h-8 w-8 text-primary-400" />
            </div>
            <h2 className="text-3xl font-black text-white tracking-tighter uppercase mb-2">Vinyl Mixer</h2>
            <p className="text-primary-500 text-xs font-bold uppercase tracking-widest max-w-[260px] mx-auto">
              Curate custom vinyl mixes from your personal Discogs collection
            </p>
        </div>

        {/* Mode Selector: Quick Mix vs DJ Set */}
        <div className="flex bg-primary-900/50 p-1 rounded-2xl border border-primary-800 mb-6">
          <button 
            onClick={() => {
              triggerHaptic('selection');
              setMode('PLAYLIST');
            }}
            className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${mode === 'PLAYLIST' ? 'bg-primary-600 text-white shadow-lg' : 'text-primary-500 hover:text-primary-400'}`}
          >
            <Zap className="h-3 w-3" />
            Quick Mix
          </button>
          <button 
            onClick={() => {
              triggerHaptic('selection');
              setMode('DJ_SET');
            }}
            className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${mode === 'DJ_SET' ? 'bg-primary-600 text-white shadow-lg' : 'text-primary-500 hover:text-primary-400'}`}
          >
            <Clock className="h-3 w-3" />
            DJ Set
          </button>
        </div>

        <form onSubmit={handleGenerate} className="space-y-6">
            {/* Format Selection: All Formats (incl. LP) vs 7" Only vs 12" Only */}
            <div className="space-y-2">
                <div className="flex justify-between items-center ml-1">
                  <label className="text-[10px] font-black text-primary-400 uppercase tracking-widest flex items-center gap-1.5">
                    <Disc3 className="h-3.5 w-3.5 text-primary-400" />
                    Format Selection
                  </label>
                  <span className="text-[9px] font-bold text-primary-500 uppercase tracking-wider">
                    {currentEligibleCount} {currentEligibleCount === 1 ? 'record' : 'records'} available
                  </span>
                </div>
                
                <div className="grid grid-cols-3 gap-2 bg-primary-900/60 p-1.5 rounded-2xl border border-primary-800">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setFormatFilter('ALL');
                    }}
                    className={`py-2.5 px-2 rounded-xl text-center transition-all ${
                      formatFilter === 'ALL'
                        ? 'bg-primary-600 text-white shadow-md'
                        : 'text-primary-400 hover:text-primary-200 hover:bg-primary-800/40'
                    }`}
                  >
                    <span className="block text-[10px] font-black uppercase tracking-wider">All Formats</span>
                    <span className="block text-[8px] font-bold opacity-80 uppercase tracking-tighter mt-0.5">
                      Incl. LP ({allCount})
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setFormatFilter('7_INCH');
                    }}
                    className={`py-2.5 px-2 rounded-xl text-center transition-all ${
                      formatFilter === '7_INCH'
                        ? 'bg-primary-600 text-white shadow-md'
                        : 'text-primary-400 hover:text-primary-200 hover:bg-primary-800/40'
                    }`}
                  >
                    <span className="block text-[10px] font-black uppercase tracking-wider">7" Only</span>
                    <span className="block text-[8px] font-bold opacity-80 uppercase tracking-tighter mt-0.5">
                      Singles ({sevenInchCount})
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setFormatFilter('12_INCH');
                    }}
                    className={`py-2.5 px-2 rounded-xl text-center transition-all ${
                      formatFilter === '12_INCH'
                        ? 'bg-primary-600 text-white shadow-md'
                        : 'text-primary-400 hover:text-primary-200 hover:bg-primary-800/40'
                    }`}
                  >
                    <span className="block text-[10px] font-black uppercase tracking-wider">12" Only</span>
                    <span className="block text-[8px] font-bold opacity-80 uppercase tracking-tighter mt-0.5">
                      Singles/EP ({twelveInchCount})
                    </span>
                  </button>
                </div>

                {currentEligibleCount === 0 && (
                  <div className="bg-amber-950/30 border border-amber-500/30 rounded-xl p-3 text-center animate-fade-in mt-1">
                    <p className="text-amber-400 text-[10px] font-bold uppercase tracking-wider">
                      No {formatFilter === '7_INCH' ? '7" Singles' : '12" Records'} found in library ({collection.length} total). Switch to "All Formats" to include your LP albums.
                    </p>
                  </div>
                )}
            </div>

            <div className="space-y-3">
                <label className="block text-[10px] font-black text-primary-400 uppercase tracking-widest ml-1">Quick Vibes</label>
                <div className="flex flex-wrap gap-2">
                    {quickVibes.map((v) => (
                        <button 
                            key={v.label}
                            type="button"
                            onClick={() => handleQuickVibe(v)}
                            className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest border transition-all ${genre === v.genre && vibe === v.vibe ? 'bg-primary-600 border-primary-500 text-white' : 'bg-primary-900 border-primary-800 text-primary-500 hover:border-primary-700'}`}
                        >
                            {v.label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="space-y-2">
                <label className="block text-[10px] font-black text-primary-400 uppercase tracking-widest ml-1">Genre Target</label>
                <input 
                    type="text"
                    value={genre}
                    onChange={(e) => setGenre(e.target.value)}
                    placeholder="e.g. Jazz, House, Post-Punk"
                    className="w-full bg-primary-900 border border-primary-800 rounded-2xl px-5 py-4 text-primary-100 placeholder-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500/30 transition-all font-bold"
                    required
                />
            </div>
            
            {mode === 'PLAYLIST' ? (
              <div className="space-y-2">
                  <label className="block text-[10px] font-black text-primary-400 uppercase tracking-widest ml-1">The Vibe</label>
                  <textarea 
                      value={vibe}
                      onChange={(e) => setVibe(e.target.value)}
                      placeholder="e.g. Late night reading, high energy workout, Sunday morning coffee..."
                      rows={3}
                      className="w-full bg-primary-900 border border-primary-800 rounded-2xl px-5 py-4 text-primary-100 placeholder-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500/30 transition-all font-bold resize-none"
                      required
                  />
              </div>
            ) : (
              <div className="space-y-6">
                <div className="space-y-3">
                  <div className="flex justify-between items-center ml-1">
                    <label className="block text-[10px] font-black text-primary-400 uppercase tracking-widest">Set Length: {setMinutes}m</label>
                    <span className="text-[10px] font-bold text-primary-600 uppercase">{Math.floor(setMinutes/60)}h {setMinutes%60}m</span>
                  </div>
                  <input 
                      type="range"
                      min="15"
                      max="120"
                      step="15"
                      value={setMinutes}
                      onChange={(e) => setSetMinutes(parseInt(e.target.value))}
                      className="w-full h-2 bg-primary-900 rounded-lg appearance-none cursor-pointer accent-primary-500"
                  />
                  <div className="flex justify-between text-[8px] font-black text-primary-700 uppercase tracking-widest px-1">
                      <span>15m</span>
                      <span>2 Hours</span>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex justify-between items-center ml-1">
                    <label className="block text-[10px] font-black text-primary-400 uppercase tracking-widest">Similarity: {similarity}%</label>
                    <Sliders className="h-3 w-3 text-primary-600" />
                  </div>
                  <input 
                      type="range"
                      min="0"
                      max="100"
                      value={similarity}
                      onChange={(e) => setSimilarity(parseInt(e.target.value))}
                      className="w-full h-2 bg-primary-900 rounded-lg appearance-none cursor-pointer accent-primary-500"
                  />
                  <div className="flex justify-between text-[8px] font-black text-primary-700 uppercase tracking-widest px-1">
                      <span>Eclectic</span>
                      <span>Cohesive</span>
                  </div>
                </div>
              </div>
            )}

            {mode === 'PLAYLIST' && (
              <div className="space-y-2">
                  <label className="block text-[10px] font-black text-primary-400 uppercase tracking-widest ml-1">Tracks: {trackCount}</label>
                  <input 
                      type="range"
                      min="3"
                      max="10"
                      value={trackCount}
                      onChange={(e) => setTrackCount(parseInt(e.target.value))}
                      className="w-full h-2 bg-primary-900 rounded-lg appearance-none cursor-pointer accent-primary-500"
                  />
                  <div className="flex justify-between text-[8px] font-black text-primary-700 uppercase tracking-widest px-1">
                      <span>Quick Mix (3)</span>
                      <span>Deep Session (10)</span>
                  </div>
              </div>
            )}

            {error && (
                <div className="bg-red-950/20 border border-red-500/30 p-4 rounded-xl">
                    <p className="text-red-400 text-[10px] font-black uppercase tracking-widest text-center">{error}</p>
                </div>
            )}

            <button 
                type="submit"
                disabled={currentEligibleCount === 0}
                className={`w-full text-white font-black py-5 rounded-2xl transition-all shadow-xl shadow-primary-900/30 mt-4 active:scale-95 uppercase tracking-widest text-sm ${
                  currentEligibleCount === 0
                    ? 'bg-primary-900/40 text-primary-600 border border-primary-800/80 cursor-not-allowed'
                    : 'bg-primary-600 hover:bg-primary-500'
                }`}
            >
                {mode === 'PLAYLIST' 
                  ? `Generate ${formatFilter === '7_INCH' ? '7" Singles ' : formatFilter === '12_INCH' ? '12" ' : ''}Playlist` 
                  : `Generate ${formatFilter === '7_INCH' ? '7" ' : formatFilter === '12_INCH' ? '12" ' : ''}DJ Set`}
            </button>
        </form>
    </div>
  );
};
