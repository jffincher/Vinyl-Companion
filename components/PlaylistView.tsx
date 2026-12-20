'use client';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { RecordItem, Playlist, PlaylistMode, MixerSubMode } from '../types';
import { generatePlaylist, generateDJSet, generateTrackMix } from '../services/geminiService';
import { fetchReleaseDetails, parseDurationToSeconds } from '../services/discogsService';
import { triggerHaptic } from '../services/haptics';
import { safeSetStorageItem } from '../lib/safeStorage';
import {
  fetchTracklistsProgressively,
  getCachedTracklistCount,
  getCachedTracksForRecord,
} from '../lib/tracklistCache';
import {
  loadSavedMixes,
  saveMixToLibrary,
  deleteSavedMix,
  rehydrateSavedMix,
} from '../lib/savedMixes';
import {
  VinylFormatFilter,
  is7InchRecord,
  is12InchRecord,
  getFormatCounts,
} from '../services/formatUtils';
import { RecordCard } from './RecordCard';
import { TrackMixRow } from './TrackMixRow';
import {
  Clock,
  Sliders,
  Zap,
  Music,
  Disc3,
  ListMusic,
  Bookmark,
  Check,
  RefreshCw,
  Trash2,
  FolderOpen,
  ShieldCheck,
  X,
} from 'lucide-react';

interface MixGenerationConfig {
  mixMode: PlaylistMode;
  subMode: MixerSubMode;
  formatFilter: VinylFormatFilter;
  genre: string;
  vibe: string;
  trackCount: number;
  setMinutes: number;
  similarity: number;
}

interface ActivePlaylist extends Playlist {
  notice?: string;
}

function formatTotalTime(totalSeconds: number): string {
  const rounded = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(rounded / 3600);
  const m = Math.floor((rounded % 3600) / 60);
  const s = rounded % 60;
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function partialShuffle<T>(items: T[], limit: number): T[] {
  const copy = items.slice();
  const count = Math.min(limit, copy.length);
  for (let i = 0; i < count; i++) {
    const j = i + Math.floor(Math.random() * (copy.length - i));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy.slice(0, count);
}

function makeMixId(): string {
  return `mix_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export const PlaylistView: React.FC<{
  collection: RecordItem[];
  updateCollection?: (collection: RecordItem[]) => void;
  apiToken?: string;
  onSelectRecord?: (record: RecordItem) => void;
}> = ({ collection, updateCollection, apiToken, onSelectRecord }) => {
  const [mixMode, setMixMode] = useState<PlaylistMode>('ALBUM_MIX');
  const [mode, setMode] = useState<MixerSubMode>('PLAYLIST');
  const [formatFilter, setFormatFilter] = useState<VinylFormatFilter>('ALL');
  const [genre, setGenre] = useState('');
  const [vibe, setVibe] = useState('');
  const [trackCount, setTrackCount] = useState(5);
  const [trackMixCount, setTrackMixCount] = useState(8);
  const [setMinutes, setSetMinutes] = useState(60);
  const [similarity, setSimilarity] = useState(70);

  const [isGenerating, setIsGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState('Gemini is analyzing your collection data');
  const [progressFraction, setProgressFraction] = useState<number | null>(null);
  const [currentPlaylist, setCurrentPlaylist] = useState<ActivePlaylist | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [savedMixes, setSavedMixes] = useState<Playlist[]>([]);
  const [cachedCount, setCachedCount] = useState<number>(0);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [justSavedId, setJustSavedId] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const generationAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSavedMixes(loadSavedMixes());
    setCachedCount(getCachedTracklistCount());
    return () => {
      generationAbortRef.current?.abort();
    };
  }, []);

  const safeCollection = useMemo(
    () =>
      Array.isArray(collection)
        ? collection.filter((r): r is RecordItem => Boolean(r && typeof r === 'object'))
        : [],
    [collection]
  );

  const { all: allCount, sevenInch: sevenInchCount, twelveInch: twelveInchCount } = useMemo(() => {
    return getFormatCounts(safeCollection);
  }, [safeCollection]);

  const currentEligibleCount = useMemo(() => {
    if (formatFilter === '7_INCH') return sevenInchCount;
    if (formatFilter === '12_INCH') return twelveInchCount;
    return allCount;
  }, [formatFilter, sevenInchCount, twelveInchCount, allCount]);

  const topGenres = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of safeCollection) {
      if (!Array.isArray(r.genre)) continue;
      for (const g of r.genre) {
        if (typeof g === 'string' && g.trim()) {
          counts.set(g.trim(), (counts.get(g.trim()) || 0) + 1);
        }
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([name]) => name);
  }, [safeCollection]);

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

  const getFormatFilteredRecords = (targetFormat: VinylFormatFilter): RecordItem[] => {
    return safeCollection.filter((r) => {
      const f = r.format || '';
      const lower = f.toLowerCase();
      if (lower.includes('cd') || lower.includes('cassette') || lower.includes('digital') || lower.includes('dvd')) {
        return false;
      }
      if (targetFormat === '7_INCH') return is7InchRecord(f);
      if (targetFormat === '12_INCH') return is12InchRecord(f);
      return true;
    });
  };

  const runMixGeneration = async (cfg: MixGenerationConfig) => {
    triggerHaptic('medium');
    if (safeCollection.length === 0) {
      setError('Your library is empty. Sync your Discogs account first.');
      return;
    }

    const formatFilteredCollection = getFormatFilteredRecords(cfg.formatFilter);
    if (formatFilteredCollection.length === 0) {
      const formatLabel = cfg.formatFilter === '7_INCH' ? '7" Singles' : '12" Records';
      setError(
        `No records matching ${formatLabel} found in your library. Select "All Formats (incl. LP)" or add more records.`
      );
      return;
    }

    generationAbortRef.current?.abort();
    const controller = new AbortController();
    generationAbortRef.current = controller;

    setIsGenerating(true);
    setError(null);
    setSaveFeedback(null);
    setProgressFraction(null);

    try {
      if (cfg.mixMode === 'TRACK_MIX') {
        const cleanGenre = cfg.genre.trim();
        const lowerGenre = cleanGenre.toLowerCase();
        const genreMatches =
          lowerGenre && lowerGenre !== 'mixed'
            ? formatFilteredCollection.filter(
                (r) =>
                  (Array.isArray(r.genre) && r.genre.some((g) => g.toLowerCase().includes(lowerGenre))) ||
                  (Array.isArray(r.styles) && r.styles.some((s) => s.toLowerCase().includes(lowerGenre)))
              )
            : [];

        const usedBroadFallback = lowerGenre && lowerGenre !== 'mixed' && genreMatches.length < 3;
        const poolSource =
          genreMatches.length >= 3 ? genreMatches : formatFilteredCollection;

        // Cache-first ordering optimized for 4,000+ record libraries (partial Fisher-Yates, zero full sort)
        const cachedCandidates: RecordItem[] = [];
        const uncachedCandidates: RecordItem[] = [];
        for (const record of poolSource) {
          const cached = getCachedTracksForRecord(record);
          if (cached && cached.length > 0) {
            cachedCandidates.push(record);
          } else {
            uncachedCandidates.push(record);
          }
        }

        const targetVerifiedReleases =
          cfg.subMode === 'DJ_SET'
            ? 16
            : Math.min(18, Math.max(cfg.trackCount + 4, 10));
        const sampledCached = partialShuffle(cachedCandidates, targetVerifiedReleases);
        const sampledUncached = partialShuffle(uncachedCandidates, 32);
        const orderedCandidates = [...sampledCached, ...sampledUncached];

        const maxFreshFetches = apiToken ? 12 : 8;

        setStatusMessage(
          sampledCached.length > 0
            ? `Found ${sampledCached.length} cached Discogs tracklists...`
            : 'Fetching verified Discogs tracklists...'
        );
        setProgressFraction(0.1);

        const progressResult = await fetchTracklistsProgressively({
          candidates: orderedCandidates,
          targetVerifiedReleases,
          maxFetches: maxFreshFetches,
          token: apiToken,
          signal: controller.signal,
          onProgress: (p) => {
            setStatusMessage(p.message);
            const frac =
              p.targetReleases > 0
                ? Math.min(0.75, 0.1 + (p.verifiedReleases / p.targetReleases) * 0.65)
                : 0.4;
            setProgressFraction(frac);
          },
        });

        setCachedCount(getCachedTracklistCount());

        if (controller.signal.aborted) return;

        if (progressResult.verified.length === 0) {
          const reason = progressResult.rateLimited
            ? 'Discogs temporarily rate-limited tracklist lookups. Please wait a moment and try again.'
            : !apiToken
            ? 'Could not retrieve verified Discogs tracklists right now. Add your free Discogs token in Account settings for smoother lookups, then try again.'
            : 'No verified tracklists could be loaded from Discogs for the matching releases. Try broadening your genre or trying again shortly.';
          setError(reason);
          return;
        }

        // Attach newly loaded tracklists to in-memory collection cache if helpful
        if (updateCollection && progressResult.fetchedCount > 0) {
          const updatedById = new Map<number, RecordItem>();
          for (const v of progressResult.verified) {
            if (!v.record.tracklist || v.record.tracklist.length === 0) {
              updatedById.set(v.record.id, {
                ...v.record,
                tracklist: v.tracks,
                ...(v.totalVerifiedSeconds > 0
                  ? { totalDurationSeconds: v.totalVerifiedSeconds }
                  : {}),
              });
            }
          }
          if (updatedById.size > 0 && safeCollection.length <= 1500) {
            const nextCollection = safeCollection.map((r) => updatedById.get(r.id) || r);
            updateCollection(nextCollection);
            safeSetStorageItem('vinyl_collection_cache', JSON.stringify(nextCollection));
          }
        }

        const totalVerifiedTracks = progressResult.verified.reduce(
          (sum, v) => sum + v.tracks.length,
          0
        );
        setStatusMessage(
          `Sequencing ${cfg.subMode === 'DJ_SET' ? `~${cfg.setMinutes}m DJ set` : `${Math.min(cfg.trackCount, totalVerifiedTracks)} tracks`} from ${totalVerifiedTracks} verified Discogs tracks...`
        );
        setProgressFraction(0.85);

        const aiResult = await generateTrackMix({
          candidates: progressResult.verified.map((v) => ({
            record: v.record,
            tracks: v.tracks,
          })),
          genre: cleanGenre || 'Mixed',
          mood: cfg.vibe.trim() || 'Balanced listening flow',
          subMode: cfg.subMode,
          trackCount: Math.min(cfg.trackCount, totalVerifiedTracks),
          setMinutes: cfg.setMinutes,
          similarity: cfg.similarity,
          signal: controller.signal,
        });

        if (controller.signal.aborted) return;

        const notices: string[] = [];
        if (progressResult.rateLimited) {
          notices.push(
            `Discogs rate limit paused lookups early — built from ${progressResult.verified.length} verified release${progressResult.verified.length === 1 ? '' : 's'}.`
          );
        }
        if (usedBroadFallback) {
          notices.push(
            `Few "${cleanGenre}" releases matched this format — widened to your ${cfg.formatFilter === '7_INCH' ? '7"' : cfg.formatFilter === '12_INCH' ? '12"' : 'vinyl'} shelf.`
          );
        }

        const created: ActivePlaylist = {
          id: makeMixId(),
          name: aiResult.name,
          description: aiResult.description,
          tracks: aiResult.tracks,
          createdAt: new Date().toISOString(),
          mode: 'TRACK_MIX',
          subMode: cfg.subMode,
          formatFilter: cfg.formatFilter,
          genre: cleanGenre || 'Mixed',
          mood: cfg.vibe.trim() || 'Balanced listening flow',
          trackCount: cfg.trackCount,
          setMinutes: cfg.setMinutes,
          similarity: cfg.similarity,
          verifiedTotalSeconds: aiResult.verifiedTotalSeconds,
          timedTrackCount: aiResult.timedTrackCount,
          notice: notices.length > 0 ? notices.join(' ') : undefined,
        };

        setCurrentPlaylist(created);
        setJustSavedId(null);
        triggerHaptic('success');
        return;
      }

      // ===== ALBUM MIX (Existing functionality preserved identically) =====
      const initialStatus =
        cfg.formatFilter === '7_INCH'
          ? cfg.subMode === 'PLAYLIST'
            ? 'Gemini is curating 7" singles...'
            : 'Analyzing 7" track lengths...'
          : cfg.formatFilter === '12_INCH'
          ? cfg.subMode === 'PLAYLIST'
            ? 'Gemini is curating 12" records...'
            : 'Analyzing 12" track lengths...'
          : cfg.subMode === 'PLAYLIST'
          ? 'Gemini is analyzing all formats (incl. LP)...'
          : 'Analyzing track lengths...';

      setStatusMessage(initialStatus);

      if (cfg.subMode === 'PLAYLIST') {
        const effectiveTrackCount = Math.min(cfg.trackCount, Math.max(1, formatFilteredCollection.length));
        const result = await generatePlaylist(
          formatFilteredCollection,
          cfg.genre || 'Mixed',
          cfg.vibe || 'Good energy',
          effectiveTrackCount,
          cfg.formatFilter
        );
        setCurrentPlaylist({
          id: makeMixId(),
          ...result,
          createdAt: new Date().toISOString(),
          mode: 'ALBUM_MIX',
          subMode: 'PLAYLIST',
          formatFilter: cfg.formatFilter,
          genre: cfg.genre || 'Mixed',
          mood: cfg.vibe || 'Good energy',
          trackCount: cfg.trackCount,
        });
        setJustSavedId(null);
        triggerHaptic('success');
      } else {
        const genreFiltered = formatFilteredCollection.filter(
          (r) =>
            (Array.isArray(r.genre) &&
              r.genre.some((g) => g.toLowerCase().includes(cfg.genre.toLowerCase()))) ||
            (Array.isArray(r.styles) &&
              r.styles.some((s) => s.toLowerCase().includes(cfg.genre.toLowerCase())))
        );

        const poolSource = genreFiltered.length >= 3 ? genreFiltered : formatFilteredCollection;
        const pool = partialShuffle(poolSource, 15);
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
                  const totalSeconds = details.tracklist.reduce(
                    (acc: number, track: { duration?: string }) =>
                      acc + parseDurationToSeconds(track.duration || ''),
                    0
                  );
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

        if (updateCollection && enrichedById.size > 0) {
          const newCollection = safeCollection.map((r) => enrichedById.get(r.id) || r);
          updateCollection(newCollection);
          if (safeCollection.length <= 1500) {
            safeSetStorageItem('vinyl_collection_cache', JSON.stringify(newCollection));
          }
        }

        setStatusMessage('Curating the perfect sequence...');
        const result = await generateDJSet(
          updatedPool,
          cfg.genre || 'Mixed',
          cfg.setMinutes,
          cfg.similarity,
          cfg.formatFilter
        );
        setCurrentPlaylist({
          id: makeMixId(),
          ...result,
          createdAt: new Date().toISOString(),
          mode: 'ALBUM_MIX',
          subMode: 'DJ_SET',
          formatFilter: cfg.formatFilter,
          genre: cfg.genre || 'Mixed',
          mood: cfg.vibe || '',
          setMinutes: cfg.setMinutes,
          similarity: cfg.similarity,
        });
        setJustSavedId(null);
        triggerHaptic('success');
      }
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === 'AbortError') return;
      setError(err?.message || 'Something went wrong while mixing.');
    } finally {
      if (generationAbortRef.current === controller) {
        setIsGenerating(false);
        setProgressFraction(null);
      }
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    await runMixGeneration({
      mixMode,
      subMode: mode,
      formatFilter,
      genre,
      vibe,
      trackCount: mixMode === 'TRACK_MIX' ? trackMixCount : trackCount,
      setMinutes,
      similarity,
    });
  };

  const handleRegenerate = async () => {
    if (!currentPlaylist) return;
    const cfg: MixGenerationConfig = {
      mixMode: currentPlaylist.mode || mixMode,
      subMode: currentPlaylist.subMode || (currentPlaylist.estimatedTotalTime ? 'DJ_SET' : mode),
      formatFilter: currentPlaylist.formatFilter || formatFilter,
      genre: currentPlaylist.genre ?? genre,
      vibe: currentPlaylist.mood ?? vibe,
      trackCount:
        currentPlaylist.trackCount ??
        ((currentPlaylist.mode || mixMode) === 'TRACK_MIX' ? trackMixCount : trackCount),
      setMinutes: currentPlaylist.setMinutes ?? setMinutes,
      similarity: currentPlaylist.similarity ?? similarity,
    };
    await runMixGeneration(cfg);
  };

  const handleSaveCurrentMix = () => {
    if (!currentPlaylist) return;
    triggerHaptic('success');
    const { notice: _notice, ...toSave } = currentPlaylist;
    void _notice;
    const next = saveMixToLibrary(toSave);
    setSavedMixes(next);
    setJustSavedId(currentPlaylist.id);
    setSaveFeedback('Saved to your mixes.');
    window.setTimeout(() => {
      setSaveFeedback((prev) => (prev === 'Saved to your mixes.' ? null : prev));
    }, 3000);
  };

  const handleOpenSavedMix = (mix: Playlist) => {
    triggerHaptic('light');
    const rehydrated = rehydrateSavedMix(mix, safeCollection);
    setCurrentPlaylist(rehydrated);
    setJustSavedId(mix.id);
    setError(null);
    setSaveFeedback(null);
    if (mix.mode) setMixMode(mix.mode);
    if (mix.subMode) setMode(mix.subMode);
    if (mix.formatFilter) setFormatFilter(mix.formatFilter);
  };

  const handleDeleteSavedMix = (mixId: string) => {
    triggerHaptic('light');
    const next = deleteSavedMix(mixId);
    setSavedMixes(next);
    setConfirmDeleteId(null);
  };

  const resetMixer = () => {
    setCurrentPlaylist(null);
    setError(null);
    setSaveFeedback(null);
  };

  const isCurrentSaved = Boolean(
    currentPlaylist && (justSavedId === currentPlaylist.id || savedMixes.some((m) => m.id === currentPlaylist.id))
  );

  // ===== LOADING VIEW =====
  if (isGenerating) {
    return (
      <div className="p-6 min-h-[60vh] flex flex-col items-center justify-center bg-primary-950 animate-fade-in">
        <div className="relative mb-7">
          <div className="w-24 h-24 rounded-full border-4 border-primary-500/20 border-t-primary-500 animate-spin" />
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="w-12 h-12 bg-primary-500 rounded-full animate-pulse opacity-50" />
          </div>
        </div>
        <h3 className="text-white font-black uppercase text-xl tracking-tighter mb-2">
          {mixMode === 'TRACK_MIX' ? 'Building Track Mix...' : 'Curating Mix...'}
        </h3>
        <p className="text-primary-400 text-xs font-bold uppercase tracking-widest text-center max-w-[280px] leading-relaxed">
          {statusMessage}
        </p>

        {progressFraction !== null && (
          <div className="w-56 max-w-full h-1.5 bg-primary-900 rounded-full overflow-hidden mt-5 border border-primary-800">
            <div
              className="h-full bg-gradient-to-r from-purple-500 to-fuchsia-400 transition-all duration-300"
              style={{ width: `${Math.round(progressFraction * 100)}%` }}
            />
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            generationAbortRef.current?.abort();
            setIsGenerating(false);
            setProgressFraction(null);
          }}
          className="mt-6 px-4 py-2 rounded-xl bg-primary-900 hover:bg-primary-800 border border-primary-800 text-[10px] font-black uppercase tracking-widest text-primary-300 transition-colors"
        >
          Cancel
        </button>
      </div>
    );
  }

  // ===== RESULT VIEW: TRACK MIX (Spotify-style verified track playlist) =====
  if (currentPlaylist && currentPlaylist.mode === 'TRACK_MIX') {
    const timedCount =
      typeof currentPlaylist.timedTrackCount === 'number'
        ? currentPlaylist.timedTrackCount
        : currentPlaylist.tracks.filter((t) => parseDurationToSeconds(t.trackDuration || '') > 0).length;
    const totalVerifiedSeconds =
      typeof currentPlaylist.verifiedTotalSeconds === 'number'
        ? currentPlaylist.verifiedTotalSeconds
        : currentPlaylist.tracks.reduce(
            (sum, t) => sum + parseDurationToSeconds(t.trackDuration || ''),
            0
          );

    const hasAllTimes = timedCount === currentPlaylist.tracks.length && currentPlaylist.tracks.length > 0;
    let runningSeconds = 0;
    let chainIntact = true;

    return (
      <div className="p-4 sm:p-6 safe-area-px pb-24 max-w-2xl mx-auto animate-fade-in space-y-5">
        {/* Top Navigation Row */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              resetMixer();
            }}
            className="min-h-[42px] bg-primary-900 hover:bg-primary-800 text-primary-300 px-3 py-2 rounded-xl border border-primary-800 active:scale-95 transition-all flex items-center gap-1.5 text-xs font-bold"
            aria-label="Back to mixer configuration"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
              <path
                fillRule="evenodd"
                d="M9.707 16.707a1 1 0 01-1.414 0l-6-6a1 1 0 010-1.414l6-6a1 1 0 011.414 1.414L5.414 9H17a1 1 0 110 2H5.414l4.293 4.293a1 1 0 010 1.414z"
                clipRule="evenodd"
              />
            </svg>
            <span>Mixer</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRegenerate}
              className="min-h-[42px] px-3 py-2 rounded-xl bg-primary-900 hover:bg-primary-800 border border-primary-700 text-primary-200 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 active:scale-95 transition-all"
            >
              <RefreshCw className="w-3.5 h-3.5 text-purple-400" />
              <span>Regenerate</span>
            </button>
            <button
              type="button"
              onClick={handleSaveCurrentMix}
              disabled={isCurrentSaved}
              className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 active:scale-95 transition-all ${
                isCurrentSaved
                  ? 'bg-green-950/50 border-green-700/60 text-green-300 cursor-default'
                  : 'bg-purple-600 hover:bg-purple-500 border-purple-400/60 text-white shadow-md'
              }`}
            >
              {isCurrentSaved ? <Check className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
              <span>{isCurrentSaved ? 'Saved' : 'Save'}</span>
            </button>
          </div>
        </div>

        {/* Spotify-style Track Mix Header Card */}
        <div className="bg-gradient-to-br from-purple-950/80 via-primary-900 to-primary-950 border border-purple-500/35 p-5 rounded-3xl shadow-xl space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="bg-purple-500/20 text-purple-200 border border-purple-400/40 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" />
              Verified Discogs Track Mix
            </span>
            <span className="bg-primary-950/80 text-primary-300 border border-primary-700/70 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider">
              {currentPlaylist.formatFilter === '7_INCH'
                ? '7" Singles Only'
                : currentPlaylist.formatFilter === '12_INCH'
                ? '12" Only'
                : 'All Vinyl Formats'}
            </span>
            <span className="bg-primary-950/80 text-primary-300 border border-primary-700/70 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider">
              {currentPlaylist.subMode === 'DJ_SET'
                ? `DJ Set (~${currentPlaylist.setMinutes || 60}m target)`
                : 'Quick Mix'}
            </span>
          </div>

          <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight leading-tight">
            {currentPlaylist.name}
          </h2>

          {currentPlaylist.description && (
            <p className="text-primary-300 text-xs sm:text-sm leading-relaxed">
              {currentPlaylist.description}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-primary-800/80 text-xs">
            <span className="font-black text-white tabular-nums">
              {currentPlaylist.tracks.length} {currentPlaylist.tracks.length === 1 ? 'track' : 'tracks'}
            </span>
            <span className="text-purple-200 font-bold tabular-nums flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-purple-400" />
              {totalVerifiedSeconds > 0
                ? hasAllTimes
                  ? `${formatTotalTime(totalVerifiedSeconds)} total playing time`
                  : `${formatTotalTime(totalVerifiedSeconds)} verified (${timedCount}/${currentPlaylist.tracks.length} timed)`
                : 'Durations not listed on Discogs'}
            </span>
            {currentPlaylist.genre && currentPlaylist.genre !== 'Mixed' && (
              <span className="text-primary-400 font-semibold">{currentPlaylist.genre}</span>
            )}
          </div>
        </div>

        {(currentPlaylist.notice || saveFeedback) && (
          <div className="space-y-2">
            {currentPlaylist.notice && (
              <div className="bg-amber-950/30 border border-amber-500/40 rounded-2xl px-4 py-2.5 text-[11px] text-amber-200 leading-snug">
                {currentPlaylist.notice}
              </div>
            )}
            {saveFeedback && (
              <div className="bg-green-950/30 border border-green-500/40 rounded-2xl px-4 py-2.5 text-[11px] text-green-300 font-bold flex items-center gap-2">
                <Check className="w-3.5 h-3.5" />
                <span>{saveFeedback}</span>
              </div>
            )}
          </div>
        )}

        {/* Ordered Track List */}
        <div className="space-y-2.5">
          <div className="flex justify-between items-center px-1">
            <h3 className="text-[10px] font-black text-primary-400 uppercase tracking-widest">
              Listening Sequence
            </h3>
            <span className="text-[10px] font-bold text-primary-500">
              Tap any track to view record details
            </span>
          </div>

          <div className="space-y-2">
            {currentPlaylist.tracks.map((mixTrack, index) => {
              const startTimeLabel = chainIntact ? formatTotalTime(runningSeconds) : null;
              const sec = parseDurationToSeconds(mixTrack.trackDuration || '');
              if (sec > 0) {
                runningSeconds += sec;
              } else {
                // Stop showing cumulative start timestamps rather than inventing missing durations
                chainIntact = false;
              }

              return (
                <TrackMixRow
                  key={`${mixTrack.record.id}-${mixTrack.trackPosition || index}-${index}`}
                  index={index}
                  mixTrack={mixTrack}
                  startTimeLabel={startTimeLabel}
                  onSelectRecord={onSelectRecord ? () => onSelectRecord(mixTrack.record) : undefined}
                />
              );
            })}
          </div>
        </div>

        {/* Bottom Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
          <button
            type="button"
            onClick={handleRegenerate}
            className="w-full min-h-[46px] bg-primary-900 hover:bg-primary-800 border border-primary-700 text-white font-black py-3.5 rounded-2xl uppercase tracking-widest text-xs transition-all active:scale-[0.98] flex items-center justify-center gap-2"
          >
            <RefreshCw className="w-4 h-4 text-purple-400" />
            <span>Regenerate Mix</span>
          </button>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              resetMixer();
            }}
            className="w-full min-h-[46px] bg-primary-950 hover:bg-primary-900 border border-primary-800 text-primary-200 font-black py-3.5 rounded-2xl uppercase tracking-widest text-xs transition-all active:scale-[0.98]"
          >
            Create New Mix
          </button>
        </div>
      </div>
    );
  }

  // ===== RESULT VIEW: ALBUM MIX (Existing layout preserved + Save & Regenerate) =====
  if (currentPlaylist) {
    return (
      <div className="p-4 sm:p-6 safe-area-px pb-24 max-w-2xl mx-auto animate-fade-in space-y-6">
        <div className="flex justify-between items-start gap-2">
          <button
            type="button"
            onClick={resetMixer}
            className="bg-primary-900 text-primary-400 p-2.5 rounded-xl border border-primary-800 active:scale-95 transition-all"
            aria-label="Back to mixer configuration"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path
                fillRule="evenodd"
                d="M9.707 16.707a1 1 0 01-1.414 0l-6-6a1 1 0 010-1.414l6-6a1 1 0 011.414 1.414L5.414 9H17a1 1 0 110 2H5.414l4.293 4.293a1 1 0 010 1.414z"
                clipRule="evenodd"
              />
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
                {currentPlaylist.estimatedTotalTime ? `DJ Set (${currentPlaylist.estimatedTotalTime}m)` : 'Album Mix'}
              </span>
            </div>
            <h2 className="text-2xl font-black text-white tracking-tighter uppercase leading-none">
              {currentPlaylist.name}
            </h2>
          </div>
        </div>

        <div className="bg-primary-900/50 border border-primary-800 p-5 rounded-3xl relative overflow-hidden">
          <div className="absolute -top-4 -right-4 opacity-5">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-24 w-24" fill="currentColor" viewBox="0 0 24 24">
              <path d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141 4.32-1.38 9.841-.719 13.44 1.5.42.3.6.84.301 1.32zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z" />
            </svg>
          </div>
          <p className="text-primary-400 text-sm leading-relaxed italic relative z-10">
            &ldquo;{currentPlaylist.description}&rdquo;
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleSaveCurrentMix}
            disabled={isCurrentSaved}
            className={`flex-1 min-h-[42px] px-3 py-2 rounded-xl border text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-1.5 active:scale-95 transition-all ${
              isCurrentSaved
                ? 'bg-green-950/50 border-green-700/60 text-green-300 cursor-default'
                : 'bg-purple-600 hover:bg-purple-500 border-purple-400/60 text-white shadow-md'
            }`}
          >
            {isCurrentSaved ? <Check className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
            <span>{isCurrentSaved ? 'Saved' : 'Save Mix'}</span>
          </button>
          <button
            type="button"
            onClick={handleRegenerate}
            className="flex-1 min-h-[42px] px-3 py-2 rounded-xl bg-primary-900 hover:bg-primary-800 border border-primary-700 text-primary-200 text-[10px] font-black uppercase tracking-widest flex items-center justify-center gap-1.5 active:scale-95 transition-all"
          >
            <RefreshCw className="w-3.5 h-3.5 text-purple-400" />
            <span>Regenerate</span>
          </button>
        </div>

        {saveFeedback && (
          <div className="bg-green-950/30 border border-green-500/40 rounded-2xl px-4 py-2.5 text-[11px] text-green-300 font-bold flex items-center gap-2">
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{saveFeedback}</span>
          </div>
        )}

        <div className="space-y-4">
          <div className="flex justify-between items-center ml-1">
            <h3 className="text-[10px] font-black text-primary-500 uppercase tracking-widest">
              Tracklist Sequence &amp; Timeline
            </h3>
            <span className="text-[9px] font-bold text-primary-600 uppercase">
              {currentPlaylist.tracks.length} {currentPlaylist.tracks.length === 1 ? 'track' : 'tracks'}
            </span>
          </div>
          <div className="space-y-0">
            {(() => {
              let cumulativeSeconds = 0;
              return currentPlaylist.tracks.map((mixTrack, index) => {
                const startTime = cumulativeSeconds;

                let duration = mixTrack.trackDuration
                  ? parseDurationToSeconds(mixTrack.trackDuration)
                  : 0;
                if (duration <= 0) {
                  duration =
                    currentPlaylist.formatFilter === '7_INCH'
                      ? 210
                      : currentPlaylist.formatFilter === '12_INCH'
                      ? 360
                      : 300;
                }

                cumulativeSeconds += duration;

                return (
                  <div key={`${mixTrack.record.id}-${index}`} className="flex gap-4 group relative">
                    <div className="flex flex-col items-center w-12 flex-shrink-0">
                      <div className="bg-primary-900 text-primary-400 text-[9px] font-black px-1.5 py-1 rounded-md border border-primary-800 z-10">
                        {formatTotalTime(startTime)}
                      </div>
                      {index < currentPlaylist.tracks.length - 1 && (
                        <div className="w-0.5 flex-1 bg-gradient-to-b from-primary-800 to-transparent my-1" />
                      )}
                    </div>

                    <div className="flex-1 pb-6">
                      <RecordCard
                        record={mixTrack.record}
                        trackTitle={mixTrack.trackTitle}
                        trackPosition={mixTrack.trackPosition}
                        onClick={() => onSelectRecord?.(mixTrack.record)}
                      />

                      <div className="mt-1 ml-1 flex items-center gap-2">
                        <span className="text-[9px] font-bold text-primary-600 uppercase tracking-tighter">
                          {mixTrack.trackDuration
                            ? `Track Duration: ${mixTrack.trackDuration}`
                            : `Est. Duration: ${formatTotalTime(duration)}`}
                        </span>
                        {index === currentPlaylist.tracks.length - 1 && (
                          <span className="text-[9px] font-black text-primary-400 uppercase tracking-widest bg-primary-900/50 px-2 py-0.5 rounded border border-primary-800">
                            Ends at {formatTotalTime(cumulativeSeconds)}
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
          type="button"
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

  // ===== CONFIGURATION VIEW =====
  return (
    <div className="p-4 sm:p-6 safe-area-px pb-24 max-w-2xl mx-auto animate-fade-in space-y-6">
      <div className="text-center">
        <div className="w-16 h-16 bg-primary-900/20 rounded-3xl flex items-center justify-center mx-auto mb-4 border border-primary-500/30">
          <Music className="h-8 w-8 text-primary-400" />
        </div>
        <h2 className="text-3xl font-black text-white tracking-tighter uppercase mb-1.5">Vinyl Mixer</h2>
        <p className="text-primary-500 text-xs font-bold uppercase tracking-widest max-w-[280px] mx-auto">
          Curate custom vinyl mixes from your personal Discogs collection
        </p>
      </div>

      {/* Primary Mode Switcher: Album Mix vs Track Mix */}
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-1.5 bg-primary-900/60 p-1.5 rounded-2xl border border-primary-800">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setMixMode('ALBUM_MIX');
              setError(null);
            }}
            className={`min-h-[46px] flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl transition-all ${
              mixMode === 'ALBUM_MIX'
                ? 'bg-primary-600 text-white shadow-lg'
                : 'text-primary-400 hover:text-primary-200'
            }`}
          >
            <Disc3 className="w-4 h-4 flex-shrink-0" />
            <div className="text-left leading-tight">
              <span className="block text-[11px] font-black uppercase tracking-wider">Album Mix</span>
              <span className="block text-[8px] font-bold opacity-80">Classic selector</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setMixMode('TRACK_MIX');
              setError(null);
            }}
            className={`min-h-[46px] flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl transition-all ${
              mixMode === 'TRACK_MIX'
                ? 'bg-gradient-to-r from-purple-600 to-fuchsia-600 text-white shadow-lg'
                : 'text-primary-400 hover:text-primary-200'
            }`}
          >
            <ListMusic className="w-4 h-4 flex-shrink-0" />
            <div className="text-left leading-tight">
              <span className="block text-[11px] font-black uppercase tracking-wider">Track Mix</span>
              <span className="block text-[8px] font-bold opacity-80">Verified songs</span>
            </div>
          </button>
        </div>

        {mixMode === 'TRACK_MIX' && (
          <div className="bg-purple-950/30 border border-purple-500/30 rounded-xl px-3.5 py-2.5 flex items-start justify-between gap-2 text-[11px] text-purple-200/90">
            <div className="flex items-start gap-2 min-w-0">
              <ShieldCheck className="w-3.5 h-3.5 text-purple-400 flex-shrink-0 mt-0.5" />
              <span className="leading-snug">
                Uses exact Discogs release IDs — only real tracks, sides &amp; durations from records you own.
                {cachedCount > 0 && (
                  <span className="text-purple-300 font-bold"> ({cachedCount} cached)</span>
                )}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Sub-mode Selector: Quick Mix vs DJ Set */}
      <div className="flex bg-primary-900/50 p-1 rounded-2xl border border-primary-800">
        <button
          type="button"
          onClick={() => {
            triggerHaptic('selection');
            setMode('PLAYLIST');
          }}
          className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
            mode === 'PLAYLIST' ? 'bg-primary-600 text-white shadow-lg' : 'text-primary-500 hover:text-primary-400'
          }`}
        >
          <Zap className="h-3 w-3" />
          Quick Mix
        </button>
        <button
          type="button"
          onClick={() => {
            triggerHaptic('selection');
            setMode('DJ_SET');
          }}
          className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
            mode === 'DJ_SET' ? 'bg-primary-600 text-white shadow-lg' : 'text-primary-500 hover:text-primary-400'
          }`}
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

          <div className="grid grid-cols-3 gap-1.5 sm:gap-2 bg-primary-900/60 p-1.5 rounded-2xl border border-primary-800">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setFormatFilter('ALL');
              }}
              className={`py-2.5 px-1.5 sm:px-2 rounded-xl text-center transition-all ${
                formatFilter === 'ALL'
                  ? 'bg-primary-600 text-white shadow-md'
                  : 'text-primary-400 hover:text-primary-200 hover:bg-primary-800/40'
              }`}
            >
              <span className="block text-[10px] font-black uppercase tracking-wider leading-tight">All Formats</span>
              <span className="block text-[8px] font-bold opacity-80 uppercase tracking-tighter leading-tight mt-0.5">
                Incl. LP ({allCount})
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setFormatFilter('7_INCH');
              }}
              className={`py-2.5 px-1.5 sm:px-2 rounded-xl text-center transition-all ${
                formatFilter === '7_INCH'
                  ? 'bg-primary-600 text-white shadow-md'
                  : 'text-primary-400 hover:text-primary-200 hover:bg-primary-800/40'
              }`}
            >
              <span className="block text-[10px] font-black uppercase tracking-wider leading-tight">7&quot; Only</span>
              <span className="block text-[8px] font-bold opacity-80 uppercase tracking-tighter leading-tight mt-0.5">
                Singles ({sevenInchCount})
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setFormatFilter('12_INCH');
              }}
              className={`py-2.5 px-1.5 sm:px-2 rounded-xl text-center transition-all ${
                formatFilter === '12_INCH'
                  ? 'bg-primary-600 text-white shadow-md'
                  : 'text-primary-400 hover:text-primary-200 hover:bg-primary-800/40'
              }`}
            >
              <span className="block text-[10px] font-black uppercase tracking-wider leading-tight">12&quot; Only</span>
              <span className="block text-[8px] font-bold opacity-80 uppercase tracking-tighter leading-tight mt-0.5">
                Singles/EP ({twelveInchCount})
              </span>
            </button>
          </div>

          {currentEligibleCount === 0 && (
            <div className="bg-amber-950/30 border border-amber-500/30 rounded-xl p-3 text-center animate-fade-in mt-1">
              <p className="text-amber-400 text-[10px] font-bold uppercase tracking-wider">
                No {formatFilter === '7_INCH' ? '7" Singles' : '12" Records'} found in library ({safeCollection.length} total). Switch to &ldquo;All Formats&rdquo; to include your LP albums.
              </p>
            </div>
          )}
        </div>

        <div className="space-y-3">
          <label className="block text-[10px] font-black text-primary-400 uppercase tracking-widest ml-1">
            Quick Vibes
          </label>
          <div className="flex flex-wrap gap-2">
            {quickVibes.map((v) => (
              <button
                key={v.label}
                type="button"
                onClick={() => handleQuickVibe(v)}
                className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest border transition-all ${
                  genre === v.genre && vibe === v.vibe
                    ? 'bg-primary-600 border-primary-500 text-white'
                    : 'bg-primary-900 border-primary-800 text-primary-500 hover:border-primary-700'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between ml-1">
            <label className="block text-[10px] font-black text-primary-400 uppercase tracking-widest">
              Genre Target {mixMode === 'TRACK_MIX' && <span className="text-primary-600">(Optional)</span>}
            </label>
            {genre && (
              <button
                type="button"
                onClick={() => setGenre('')}
                className="text-[10px] text-primary-500 hover:text-primary-300 flex items-center gap-0.5"
              >
                <X className="w-3 h-3" />
                Clear
              </button>
            )}
          </div>
          <input
            type="text"
            value={genre}
            onChange={(e) => setGenre(e.target.value)}
            placeholder={mixMode === 'TRACK_MIX' ? 'e.g. Jazz, House, Rock (or leave blank for Mixed)' : 'e.g. Jazz, House, Post-Punk'}
            className="w-full bg-primary-900 border border-primary-800 rounded-2xl px-5 py-4 text-primary-100 placeholder-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500/30 transition-all font-bold"
            required={mixMode === 'ALBUM_MIX'}
          />
          {mixMode === 'TRACK_MIX' && topGenres.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {topGenres.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setGenre(g);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                    genre.toLowerCase() === g.toLowerCase()
                      ? 'bg-purple-600/40 border-purple-400 text-white'
                      : 'bg-primary-950 border-primary-800 text-primary-400 hover:text-primary-200'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          )}
        </div>

        {mode === 'PLAYLIST' ? (
          <div className="space-y-2">
            <label className="block text-[10px] font-black text-primary-400 uppercase tracking-widest ml-1">
              {mixMode === 'TRACK_MIX' ? (
                <>
                  Mood / Vibe <span className="text-primary-600">(Optional)</span>
                </>
              ) : (
                'The Vibe'
              )}
            </label>
            <textarea
              value={vibe}
              onChange={(e) => setVibe(e.target.value)}
              placeholder="e.g. Late night reading, high energy workout, Sunday morning coffee..."
              rows={3}
              className="w-full bg-primary-900 border border-primary-800 rounded-2xl px-5 py-4 text-primary-100 placeholder-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500/30 transition-all font-bold resize-none"
              required={mixMode === 'ALBUM_MIX'}
            />
          </div>
        ) : (
          <div className="space-y-6">
            <div className="space-y-3">
              <div className="flex justify-between items-center ml-1">
                <label className="block text-[10px] font-black text-primary-400 uppercase tracking-widest">
                  Set Length: {setMinutes}m
                </label>
                <span className="text-[10px] font-bold text-primary-600 uppercase">
                  {Math.floor(setMinutes / 60)}h {setMinutes % 60}m
                </span>
              </div>
              <input
                type="range"
                min="15"
                max="120"
                step="15"
                value={setMinutes}
                onChange={(e) => setSetMinutes(parseInt(e.target.value, 10))}
                className="w-full h-2 bg-primary-900 rounded-lg appearance-none cursor-pointer accent-primary-500"
              />
              <div className="flex justify-between text-[8px] font-black text-primary-700 uppercase tracking-widest px-1">
                <span>15m</span>
                <span>2 Hours</span>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex justify-between items-center ml-1">
                <label className="block text-[10px] font-black text-primary-400 uppercase tracking-widest">
                  Similarity: {similarity}%
                </label>
                <Sliders className="h-3 w-3 text-primary-600" />
              </div>
              <input
                type="range"
                min="0"
                max="100"
                value={similarity}
                onChange={(e) => setSimilarity(parseInt(e.target.value, 10))}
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
            <label className="block text-[10px] font-black text-primary-400 uppercase tracking-widest ml-1">
              Tracks: {mixMode === 'TRACK_MIX' ? trackMixCount : trackCount}
            </label>
            {mixMode === 'TRACK_MIX' ? (
              <>
                <input
                  type="range"
                  min="3"
                  max="20"
                  value={trackMixCount}
                  onChange={(e) => setTrackMixCount(parseInt(e.target.value, 10))}
                  className="w-full h-2 bg-primary-900 rounded-lg appearance-none cursor-pointer accent-purple-500"
                />
                <div className="flex justify-between text-[8px] font-black text-primary-700 uppercase tracking-widest px-1">
                  <span>Quick Mix (3)</span>
                  <span>Extended Playlist (20)</span>
                </div>
              </>
            ) : (
              <>
                <input
                  type="range"
                  min="3"
                  max="10"
                  value={trackCount}
                  onChange={(e) => setTrackCount(parseInt(e.target.value, 10))}
                  className="w-full h-2 bg-primary-900 rounded-lg appearance-none cursor-pointer accent-primary-500"
                />
                <div className="flex justify-between text-[8px] font-black text-primary-700 uppercase tracking-widest px-1">
                  <span>Quick Mix (3)</span>
                  <span>Deep Session (10)</span>
                </div>
              </>
            )}
          </div>
        )}

        {error && (
          <div className="bg-red-950/20 border border-red-500/30 p-4 rounded-xl">
            <p className="text-red-400 text-xs font-bold text-center leading-relaxed">{error}</p>
          </div>
        )}

        <button
          type="submit"
          disabled={currentEligibleCount === 0}
          className={`w-full text-white font-black py-5 rounded-2xl transition-all shadow-xl shadow-primary-900/30 mt-2 active:scale-95 uppercase tracking-widest text-sm ${
            currentEligibleCount === 0
              ? 'bg-primary-900/40 text-primary-600 border border-primary-800/80 cursor-not-allowed'
              : mixMode === 'TRACK_MIX'
              ? 'bg-gradient-to-r from-purple-600 to-fuchsia-600 hover:from-purple-500 hover:to-fuchsia-500'
              : 'bg-primary-600 hover:bg-primary-500'
          }`}
        >
          {mixMode === 'TRACK_MIX'
            ? mode === 'PLAYLIST'
              ? `Generate ${formatFilter === '7_INCH' ? '7" ' : formatFilter === '12_INCH' ? '12" ' : ''}Track Mix`
              : `Generate ${formatFilter === '7_INCH' ? '7" ' : formatFilter === '12_INCH' ? '12" ' : ''}Track DJ Set`
            : mode === 'PLAYLIST'
            ? `Generate ${formatFilter === '7_INCH' ? '7" Singles ' : formatFilter === '12_INCH' ? '12" ' : ''}Playlist`
            : `Generate ${formatFilter === '7_INCH' ? '7" ' : formatFilter === '12_INCH' ? '12" ' : ''}DJ Set`}
        </button>
      </form>

      {/* Saved Mixes Library */}
      {savedMixes.length > 0 && (
        <div className="bg-primary-900/40 border border-primary-800 rounded-3xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-black uppercase tracking-widest text-primary-300 flex items-center gap-2">
              <Bookmark className="w-3.5 h-3.5 text-purple-400" />
              Saved Mixes
            </h3>
            <span className="text-[10px] font-bold text-primary-500 tabular-nums">
              {savedMixes.length} saved
            </span>
          </div>

          <div className="space-y-2">
            {savedMixes.map((mix) => {
              const isTrack = mix.mode === 'TRACK_MIX';
              const dateLabel = mix.createdAt
                ? new Date(mix.createdAt).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                  })
                : '';

              return (
                <div
                  key={mix.id}
                  className="bg-primary-950/90 border border-primary-800 rounded-2xl p-3 flex items-center justify-between gap-2.5"
                >
                  <button
                    type="button"
                    onClick={() => handleOpenSavedMix(mix)}
                    className="flex-1 min-w-0 text-left space-y-0.5"
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`text-[8px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border ${
                          isTrack
                            ? 'bg-purple-950/60 text-purple-200 border-purple-500/40'
                            : 'bg-primary-900 text-primary-300 border-primary-700'
                        }`}
                      >
                        {isTrack ? 'Track Mix' : 'Album Mix'}
                      </span>
                      <span className="text-[9px] font-bold text-primary-500 tabular-nums">
                        {mix.tracks.length} {mix.tracks.length === 1 ? 'track' : 'tracks'}
                        {typeof mix.verifiedTotalSeconds === 'number' && mix.verifiedTotalSeconds > 0
                          ? ` · ${formatTotalTime(mix.verifiedTotalSeconds)}`
                          : ''}
                        {dateLabel ? ` · ${dateLabel}` : ''}
                      </span>
                    </div>
                    <h4 className="text-sm font-black text-white truncate">{mix.name}</h4>
                  </button>

                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => handleOpenSavedMix(mix)}
                      className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-primary-900 hover:bg-primary-800 border border-primary-700 text-primary-200 text-[10px] font-black uppercase tracking-wider flex items-center gap-1"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-purple-400" />
                      <span className="hidden sm:inline">Open</span>
                    </button>

                    {confirmDeleteId === mix.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDeleteSavedMix(mix.id)}
                          className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-[10px] font-black uppercase"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[38px] px-2 py-1.5 rounded-xl bg-primary-900 text-primary-300 border border-primary-700 text-[10px] font-bold"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          setConfirmDeleteId(mix.id);
                        }}
                        aria-label={`Delete ${mix.name}`}
                        className="min-h-[38px] min-w-[38px] rounded-xl bg-primary-900 hover:bg-red-950/40 border border-primary-800 hover:border-red-900/40 text-primary-500 hover:text-red-400 flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
