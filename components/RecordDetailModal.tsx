
import React, { useEffect, useState } from 'react';
import { Disc3 } from 'lucide-react';
import { RecordItem, ReleaseDetails } from '../types';
import { generateAlbumTrivia } from '../services/geminiService';
import { fetchReleaseDetails } from '../services/discogsService';
import { triggerHaptic } from '../services/haptics';
import { safeGetStorageItem } from '../lib/safeStorage';
import { setCachedCountry } from '../lib/countryCache';

interface RecordDetailModalProps {
  record: RecordItem;
  onClose: () => void;
  onCountryResolved?: (releaseId: number, country: string) => void;
}

const SpotifyIcon = ({ className }: { className?: string }) => (
  <svg role="img" viewBox="0 0 24 24" fill="currentColor" className={className} xmlns="http://www.w3.org/2000/svg">
    <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141 4.32-1.38 9.841-.719 13.44 1.5.42.3.6.84.301 1.32zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/>
  </svg>
);

const YouTubeIcon = ({ className }: { className?: string }) => (
  <svg role="img" viewBox="0 0 24 24" fill="currentColor" className={className} xmlns="http://www.w3.org/2000/svg">
    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
  </svg>
);

export const RecordDetailModal: React.FC<RecordDetailModalProps> = ({ record, onClose, onCountryResolved }) => {
  const [trivia, setTrivia] = useState<string>('');
  const [details, setDetails] = useState<ReleaseDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [triviaError, setTriviaError] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(true);
  const [imageError, setImageError] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [triviaAttempt, setTriviaAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let isActive = true;

    setLoading(true);
    setTrivia('');
    setTriviaError(false);

    generateAlbumTrivia(record.artist, record.title, {
      signal: controller.signal,
      onChunk: (partial) => {
        if (!isActive) return;
        setTrivia(partial);
        setLoading(false);
      },
    })
      .then((finalText) => {
        if (!isActive) return;
        setTrivia(finalText);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!isActive || (err instanceof Error && err.name === 'AbortError')) return;
        setTriviaError(true);
        setLoading(false);
      });

    return () => {
      isActive = false;
      controller.abort();
    };
  }, [record.id, record.artist, record.title, triviaAttempt]);

  useEffect(() => {
    let mounted = true;
    setDetailsLoading(true);
    setDetails(null);
    setImageError(false);
    setIsFullscreen(false);

    const token = safeGetStorageItem('discogs_token') || undefined;

    const targetReleaseId = record.releaseId || record.id;
    fetchReleaseDetails(targetReleaseId, token)
      .then(releaseData => {
        if (releaseData?.country) {
          setCachedCountry(targetReleaseId, releaseData.country);
          onCountryResolved?.(targetReleaseId, releaseData.country);
        }
        if (mounted) {
          setDetails(releaseData);
          setDetailsLoading(false);
        }
      })
      .catch(() => {
        if (mounted) {
          setDetailsLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, [record.id, record.releaseId, onCountryResolved]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 animate-fade-in">
      {/* Backdrop */}
      <div 
        className="absolute inset-0 bg-primary-950/95 backdrop-blur-md transition-opacity" 
        onClick={() => {
          triggerHaptic('light');
          onClose();
        }}
      ></div>

        {/* Fullscreen Cover Overlay */}
        {isFullscreen && !imageError && record.coverImage && (
          <div 
            className="fixed inset-0 z-[100] bg-black/95 flex items-center justify-center p-4 animate-fade-in cursor-zoom-out"
            onClick={() => {
              triggerHaptic('light');
              setIsFullscreen(false);
            }}
          >
            <img 
              src={record.coverImage} 
              alt={record.title} 
              referrerPolicy="no-referrer"
              className="max-w-full max-h-full object-contain shadow-2xl animate-scale-up"
            />
            <button
              aria-label="Close fullscreen cover"
              className="absolute top-[max(1rem,env(safe-area-inset-top))] right-[max(1rem,env(safe-area-inset-right))] min-w-[44px] min-h-[44px] flex items-center justify-center rounded-2xl bg-black/40 text-white/80 hover:text-white transition-colors"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}

      {/* Modal Content */}
      <div className="bg-primary-900 rounded-3xl shadow-2xl border border-primary-800 w-full max-w-lg md:max-w-3xl relative flex flex-col max-h-[90dvh] overflow-hidden z-10 animate-scale-up">
        
        {/* Close Button */}
        <button 
            onClick={() => {
              triggerHaptic('light');
              onClose();
            }}
            aria-label="Close record details"
            className="absolute top-3.5 right-3.5 z-20 min-w-[44px] min-h-[44px] flex items-center justify-center bg-primary-950/70 hover:bg-primary-950 text-white rounded-2xl backdrop-blur border border-primary-800 transition-colors"
        >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
        </button>

        <div className="overflow-y-auto md:overflow-hidden md:grid md:grid-cols-[minmax(260px,42%)_1fr] custom-scrollbar flex-1 min-h-0">
            {/* Hero Image */}
            <div 
              className="w-full aspect-square md:aspect-auto md:h-full md:min-h-[340px] bg-primary-950 relative flex items-center justify-center cursor-zoom-in group/hero"
              onClick={() => {
                triggerHaptic('light');
                setIsFullscreen(true);
              }}
            >
                 {imageError || !record.coverImage ? (
                    <Disc3 className="w-32 h-32 text-primary-900 animate-[spin_15s_linear_infinite]" />
                 ) : (
                    <img 
                       src={record.coverImage} 
                       alt={record.title} 
                       referrerPolicy="no-referrer"
                       className="w-full h-full object-cover transition-transform duration-700 group-hover/hero:scale-105"
                       onError={() => setImageError(true)}
                    />
                 )}
                 <div className="absolute inset-0 bg-gradient-to-t from-primary-900 via-primary-900/20 to-transparent"></div>
                 
                 <div className="absolute top-4 left-4 opacity-0 group-hover/hero:opacity-100 transition-opacity bg-black/40 backdrop-blur-sm p-2 rounded-xl border border-white/10">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM10 7v3m0 0v3m0-3h3m-3 0H7" />
                    </svg>
                 </div>

                 <div className="absolute bottom-0 left-0 right-0 p-5 sm:p-6 md:p-7">
                      <h2 className="text-2xl sm:text-3xl font-black text-white leading-tight mb-1.5 uppercase tracking-tighter text-shadow">{record.title}</h2>
                      <p className="text-base sm:text-lg text-primary-400 font-bold tracking-tight uppercase">{record.artist}</p>
                 </div>
            </div>

            <div className="p-5 sm:p-7 md:overflow-y-auto custom-scrollbar space-y-6 sm:space-y-8 safe-area-pb">
                {/* Metadata Tags */}
                <div className="flex flex-wrap gap-2.5">
                    {record.year > 0 && (
                        <span className="px-4 py-1.5 bg-primary-800 text-primary-300 rounded-xl text-[10px] font-black uppercase tracking-widest border border-primary-700">
                            {record.year}
                        </span>
                    )}
                    {record.format && record.format.toLowerCase().includes('picture disc') ? (
                        <span className="px-4 py-1.5 bg-gradient-to-r from-purple-900/60 to-fuchsia-950/60 text-purple-200 rounded-xl text-[10px] font-black uppercase tracking-widest border border-purple-500/60 flex items-center gap-1.5 shadow-md shadow-purple-950/50">
                            <Disc3 className="w-3.5 h-3.5 text-purple-400 animate-[spin_6s_linear_infinite]" />
                            {record.format}
                        </span>
                    ) : (
                        <span className="px-4 py-1.5 bg-primary-800 text-primary-300 rounded-xl text-[10px] font-black uppercase tracking-widest border border-primary-700">
                            {record.format}
                        </span>
                    )}
                    {record.genre.map(g => (
                        <span key={g} className="px-4 py-1.5 bg-primary-900/20 text-primary-300 border border-primary-500/30 rounded-xl text-[10px] font-black uppercase tracking-widest">
                            {g}
                        </span>
                    ))}
                    {details?.labels && details.labels.length > 0 && (
                        <span className="px-4 py-1.5 bg-primary-900/40 text-primary-400 border border-primary-700 rounded-xl text-[10px] font-black uppercase tracking-widest">
                            {details.labels[0]}
                        </span>
                    )}
                    {(details?.country || record.country) && (
                        <span className="px-4 py-1.5 bg-purple-950/50 text-purple-300 border border-purple-500/40 rounded-xl text-[10px] font-black uppercase tracking-widest">
                            {details?.country || record.country}
                        </span>
                    )}
                </div>

                {/* Tracklist Section */}
                {detailsLoading ? (
                    <div className="space-y-4">
                        <div className="flex items-center gap-2">
                             <div className="w-1.5 h-4 bg-primary-500 rounded-full"></div>
                             <h3 className="text-[10px] font-black text-primary-400 uppercase tracking-widest">Tracklist</h3>
                        </div>
                        <div className="bg-primary-950/30 rounded-3xl border border-primary-800/50 overflow-hidden animate-pulse">
                            {[1, 2, 3, 4, 5].map((i) => (
                                <div key={i} className="flex items-center gap-4 p-3 px-5 border-b border-primary-800/30">
                                    <div className="h-2 bg-primary-800 rounded w-4"></div>
                                    <div className="h-2 bg-primary-800 rounded flex-1"></div>
                                    <div className="h-2 bg-primary-800 rounded w-8"></div>
                                </div>
                            ))}
                        </div>
                    </div>
                ) : details && details.tracklist.length > 0 && (
                    <div className="space-y-4">
                        <div className="flex items-center gap-2">
                             <div className="w-1.5 h-4 bg-primary-500 rounded-full"></div>
                             <h3 className="text-[10px] font-black text-primary-400 uppercase tracking-widest">Tracklist</h3>
                        </div>
                        <div className="bg-primary-950/30 rounded-3xl border border-primary-800/50 overflow-hidden">
                            {details.tracklist.map((track, idx) => (
                                <div key={idx} className={`flex items-center gap-4 p-3 px-5 text-sm ${idx !== details.tracklist.length - 1 ? 'border-b border-primary-800/30' : ''} hover:bg-primary-800/20 transition-colors group`}>
                                    <span className="text-primary-600 font-black text-[10px] w-6">{track.position || idx + 1}</span>
                                    <span className="flex-1 text-primary-100 font-medium truncate group-hover:text-white transition-colors">{track.title}</span>
                                    <span className="text-primary-500 font-mono text-[10px]">{track.duration}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Listen On Section */}
                <div>
                  <p className="text-[10px] font-black text-primary-500 uppercase tracking-widest mb-3 ml-1">Listen On</p>
                  <div className="grid grid-cols-2 gap-3">
                      <a 
                          href={`https://open.spotify.com/search/${encodeURIComponent(record.artist + " " + record.title)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-center gap-2 bg-[#1DB954]/10 hover:bg-[#1DB954]/20 text-[#1DB954] border border-[#1DB954]/30 py-3 px-4 rounded-2xl transition-all active:scale-95 group"
                      >
                          <SpotifyIcon className="w-5 h-5 opacity-80 group-hover:opacity-100" />
                          <span className="text-xs font-black uppercase tracking-widest">Spotify</span>
                      </a>
                      <a 
                          href={`https://www.youtube.com/results?search_query=${encodeURIComponent(record.artist + " " + record.title)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-center gap-2 bg-[#FF0000]/10 hover:bg-[#FF0000]/20 text-[#FF0000] border border-[#FF0000]/30 py-3 px-4 rounded-2xl transition-all active:scale-95 group"
                      >
                          <YouTubeIcon className="w-5 h-5 opacity-80 group-hover:opacity-100" />
                          <span className="text-xs font-black uppercase tracking-widest">YouTube</span>
                      </a>
                  </div>
                </div>

                {/* AI Trivia Section */}
                <div className="bg-primary-950/50 border border-primary-800 rounded-3xl p-6 relative overflow-hidden shadow-inner">
                    <div className="absolute top-0 right-0 p-4 opacity-[0.03]">
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-24 w-24 text-primary-400" viewBox="0 0 20 20" fill="currentColor">
                             <path fillRule="evenodd" d="M5 2a1 1 0 011 1v1h1a1 1 0 010 2H6v1a1 1 0 01-2 0V6H3a1 1 0 010-2h1V3a1 1 0 011-1zm0 9a1 1 0 011 1v1h1a1 1 0 110 2H6v1a1 1 0 11-2 0v-1H3a1 1 0 110-2h1v-1a1 1 0 011-1zm7-10a1 1 0 01.707.293l3 3a1 1 0 010 1.414l-3 3a1 1 0 01-1.414-1.414L12.586 5H10a1 1 0 110-2h5zM8.707 14.293l-3-3a1 1 0 111.414-1.414l2.293 2.293 2.293-2.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0z" clipRule="evenodd" />
                        </svg>
                    </div>

                    <div className="flex items-center gap-2.5 mb-5">
                        <div className="w-6 h-6 rounded-lg bg-primary-600/20 flex items-center justify-center">
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5 text-primary-400" viewBox="0 0 20 20" fill="currentColor">
                                <path fillRule="evenodd" d="M11.3 1.046A1 1 0 0112 2v5h4a1 1 0 01.82 1.573l-7 10A1 1 0 018 18v-5H4a1 1 0 01-.82-1.573l7-10a1 1 0 011.12-.38z" clipRule="evenodd" />
                            </svg>
                        </div>
                        <h3 className="text-primary-400 font-black uppercase text-[10px] tracking-widest">AI Liner Notes</h3>
                    </div>

                    {loading ? (
                        <div className="space-y-3 animate-pulse">
                            <div className="h-3 bg-primary-800 rounded-lg w-3/4"></div>
                            <div className="h-3 bg-primary-800 rounded-lg w-full"></div>
                            <div className="h-3 bg-primary-800 rounded-lg w-5/6"></div>
                        </div>
                    ) : triviaError ? (
                        <div className="flex flex-col items-center gap-3 py-2">
                            <p className="text-primary-500 text-xs font-bold uppercase tracking-widest text-center">AI failed to load</p>
                            <button 
                                onClick={() => setTriviaAttempt((n) => n + 1)}
                                className="px-4 py-1.5 bg-primary-800 hover:bg-primary-700 text-primary-300 rounded-xl text-[10px] font-black uppercase tracking-widest border border-primary-700 transition-colors"
                            >
                                Retry
                            </button>
                        </div>
                    ) : (
                        <p className="text-primary-400 leading-relaxed text-sm font-medium italic">
                            {trivia}
                        </p>
                    )}
                </div>
            </div>
        </div>
      </div>
    </div>
  );
};
