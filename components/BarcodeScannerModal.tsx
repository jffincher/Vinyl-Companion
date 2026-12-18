'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { BrowserMultiFormatReader, IScannerControls } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';
import {
  X,
  ScanBarcode,
  Camera,
  ExternalLink,
  Disc3,
  Search,
  RefreshCw,
  Key,
  Flashlight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { RecordItem } from '../types';
import {
  DiscogsBarcodeResult,
  searchDiscogsByBarcode,
} from '../services/discogsService';
import { triggerHaptic } from '../services/haptics';
import { RecordCard } from './RecordCard';

interface BarcodeScannerModalProps {
  collection: RecordItem[];
  apiToken: string;
  onUpdateToken: (newToken: string) => void;
  onSelectCollectionRecord: (record: RecordItem) => void;
  onClose: () => void;
}

function normalizeMatchText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\(\d+\)\s*$/g, '') // Strip Discogs artist disambiguation suffixes like "(2)"
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export const BarcodeScannerModal: React.FC<BarcodeScannerModalProps> = ({
  collection,
  apiToken,
  onUpdateToken,
  onSelectCollectionRecord,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  const [cameraActive, setCameraActive] = useState<boolean>(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState<boolean>(false);
  const [torchEnabled, setTorchEnabled] = useState<boolean>(false);

  const [manualBarcode, setManualBarcode] = useState<string>('');
  const [activeBarcode, setActiveBarcode] = useState<string>('');
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [discogsResults, setDiscogsResults] = useState<DiscogsBarcodeResult[]>([]);
  const [showMoreDiscogs, setShowMoreDiscogs] = useState<boolean>(false);
  const [failedCovers, setFailedCovers] = useState<Record<number, boolean>>({});

  const [tokenInput, setTokenInput] = useState<string>(apiToken || '');

  const stopCamera = useCallback(() => {
    try {
      controlsRef.current?.stop();
    } catch {
      // Ignore cleanup stop errors
    }
    controlsRef.current = null;
    setTorchSupported(false);
    setTorchEnabled(false);

    const videoEl = videoRef.current;
    if (videoEl && videoEl.srcObject) {
      const stream = videoEl.srcObject as MediaStream;
      stream.getTracks().forEach((track) => track.stop());
      videoEl.srcObject = null;
    }
  }, []);

  const runBarcodeLookup = useCallback(
    async (rawCode: string, tokenOverride?: string) => {
      const cleanCode = rawCode.trim();
      if (!cleanCode) return;

      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;

      setActiveBarcode(cleanCode);
      setManualBarcode(cleanCode);
      setSearchError(null);
      setDiscogsResults([]);
      setShowMoreDiscogs(false);
      setFailedCovers({});

      const tokenToUse = (tokenOverride ?? apiToken).trim();
      if (!tokenToUse) {
        setIsSearching(false);
        return;
      }

      setIsSearching(true);
      try {
        const results = await searchDiscogsByBarcode(cleanCode, tokenToUse, controller.signal);
        if (!controller.signal.aborted) {
          setDiscogsResults(results);
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : 'Unable to search Discogs right now.';
        setSearchError(msg);
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    },
    [apiToken]
  );

  useEffect(() => {
    if (!cameraActive) {
      stopCamera();
      return;
    }

    let cancelled = false;
    setCameraError(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera access is unavailable in this browser. Enter barcode digits below.');
      return;
    }

    const hints = new Map<DecodeHintType, unknown>();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
    ]);

    const reader = new BrowserMultiFormatReader(hints, {
      delayBetweenScanAttempts: 180,
    });

    const startScanner = async () => {
      if (!videoRef.current) return;
      try {
        const controls = await reader.decodeFromConstraints(
          {
            video: {
              facingMode: { ideal: 'environment' },
            },
            audio: false,
          },
          videoRef.current,
          (result) => {
            if (cancelled || !result) return;
            const code = result.getText()?.trim();
            if (!code) return;

            triggerHaptic('success');
            setCameraActive(false);
            runBarcodeLookup(code);
          }
        );

        if (cancelled) {
          controls.stop();
          return;
        }

        controlsRef.current = controls;

        // Detect torch support on active video track if available
        const stream = videoRef.current?.srcObject as MediaStream | null;
        const track = stream?.getVideoTracks()?.[0];
        const caps = track?.getCapabilities?.() as MediaTrackCapabilities & { torch?: boolean };
        if (caps?.torch) {
          setTorchSupported(true);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access or type the barcode below.'
            : 'Could not start camera. Make sure no other app is using it, or enter the barcode below.';
        setCameraError(msg);
      }
    };

    startScanner();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [cameraActive, runBarcodeLookup, stopCamera]);

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
      stopCamera();
    };
  }, [stopCamera]);

  const handleToggleTorch = async () => {
    const stream = videoRef.current?.srcObject as MediaStream | null;
    const track = stream?.getVideoTracks()?.[0];
    if (!track) return;
    const next = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchEnabled(next);
      triggerHaptic('light');
    } catch {
      // Ignore unsupported torch constraint errors
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualBarcode.trim();
    if (!cleaned) return;
    triggerHaptic('medium');
    setCameraActive(false);
    runBarcodeLookup(cleaned);
  };

  const handleTokenSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanToken = tokenInput.trim();
    if (!cleanToken) return;
    triggerHaptic('medium');
    onUpdateToken(cleanToken);
    if (activeBarcode) {
      runBarcodeLookup(activeBarcode, cleanToken);
    }
  };

  // Match Discogs barcode hits against user's collection (exact pressing ID first, then artist+title)
  const collectionMatches = useMemo(() => {
    if (!activeBarcode || discogsResults.length === 0) return [];

    const exactReleaseIds = new Set(discogsResults.map((r) => r.id));
    const titlePairs = discogsResults.map((r) => ({
      artist: normalizeMatchText(r.artist),
      title: normalizeMatchText(r.albumTitle),
    }));

    const matched: { record: RecordItem; matchType: 'exact' | 'other_pressing' }[] = [];
    const seenIds = new Set<number>();

    for (const item of collection) {
      const rid = item.releaseId || item.id;
      if (exactReleaseIds.has(rid) || exactReleaseIds.has(item.id)) {
        seenIds.add(item.id);
        matched.push({ record: item, matchType: 'exact' });
      }
    }

    for (const item of collection) {
      if (seenIds.has(item.id)) continue;
      const itemArtist = normalizeMatchText(item.artist);
      const itemTitle = normalizeMatchText(item.title);
      if (!itemTitle) continue;

      const isTitleMatch = titlePairs.some(
        (pair) =>
          pair.title === itemTitle &&
          (pair.artist === itemArtist ||
            pair.artist === 'unknown artist' ||
            itemArtist.includes(pair.artist) ||
            pair.artist.includes(itemArtist))
      );

      if (isTitleMatch) {
        seenIds.add(item.id);
        matched.push({ record: item, matchType: 'other_pressing' });
      }
    }

    return matched;
  }, [activeBarcode, discogsResults, collection]);

  const primaryResult = discogsResults[0] ?? null;
  const secondaryResults = discogsResults.slice(1);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-end sm:items-center justify-center sm:p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Scan vinyl barcode"
    >
      <div className="bg-primary-950 border border-primary-800 rounded-t-3xl sm:rounded-3xl w-full max-w-md sm:max-w-xl max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden">
        {/* Top Modal Bar */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-primary-800 bg-primary-900/70 flex-shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-400 text-zinc-950 flex items-center justify-center shadow-md">
              <ScanBarcode className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-black text-white tracking-tight">Barcode Scanner</h2>
              <p className="text-[11px] text-primary-400">Look up vinyl on Discogs &amp; check your shelf</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              stopCamera();
              onClose();
            }}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-primary-400 hover:text-white rounded-xl transition-colors"
            aria-label="Close scanner"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 safe-area-pb space-y-5">
          {/* Camera Viewfinder */}
          <div className="bg-primary-900/60 border border-primary-800 rounded-2xl overflow-hidden">
            {cameraActive ? (
              <div className="relative bg-black aspect-[16/10] w-full flex items-center justify-center overflow-hidden">
                <video
                  ref={videoRef}
                  className="w-full h-full object-cover"
                  playsInline
                  muted
                  autoPlay
                />
                {/* Scanning target frame */}
                {!cameraError && (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6">
                    <div className="w-64 max-w-[82%] h-28 border-2 border-amber-400/90 rounded-xl shadow-[0_0_0_9999px_rgba(9,9,11,0.45)] relative">
                      <div className="absolute inset-x-3 top-1/2 h-0.5 bg-amber-400/80 animate-pulse" />
                    </div>
                    <span className="mt-3 text-[11px] font-bold text-amber-200 bg-black/70 px-3 py-1 rounded-lg">
                      Align sleeve barcode inside frame
                    </span>
                  </div>
                )}

                {cameraError && (
                  <div className="absolute inset-0 bg-primary-950/95 p-5 flex flex-col items-center justify-center text-center gap-3">
                    <Camera className="w-8 h-8 text-amber-400" />
                    <p className="text-xs text-primary-200 leading-relaxed max-w-xs">{cameraError}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setCameraError(null);
                        setCameraActive(true);
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-black uppercase tracking-wider"
                    >
                      Retry Camera
                    </button>
                  </div>
                )}

                {/* Torch & Pause controls */}
                {!cameraError && (
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-2">
                    {torchSupported && (
                      <button
                        type="button"
                        onClick={handleToggleTorch}
                        className={`min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 backdrop-blur-md border ${
                          torchEnabled
                            ? 'bg-amber-400 text-zinc-950 border-amber-300'
                            : 'bg-black/60 text-white border-white/20'
                        }`}
                        aria-label="Toggle flashlight"
                      >
                        <Flashlight className="w-3.5 h-3.5" />
                        <span>Light</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCameraActive(false)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-black/60 text-white border border-white/20 text-xs font-bold backdrop-blur-md"
                    >
                      Pause
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate">
                    {activeBarcode ? `Barcode: ${activeBarcode}` : 'Camera paused'}
                  </p>
                  <p className="text-[11px] text-primary-400">
                    Tap Scan Again to open the camera
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setCameraActive(true);
                  }}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-black uppercase tracking-wider flex items-center gap-1.5 whitespace-nowrap flex-shrink-0 active:scale-95 transition-all"
                >
                  <Camera className="w-4 h-4" />
                  <span>Scan Again</span>
                </button>
              </div>
            )}

            {/* Manual Barcode Lookup Fallback */}
            <form
              onSubmit={handleManualSubmit}
              className="p-3 border-t border-primary-800 bg-primary-950/70 flex items-center gap-2"
            >
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-primary-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  inputMode="numeric"
                  value={manualBarcode}
                  onChange={(e) => setManualBarcode(e.target.value)}
                  placeholder="Or type barcode digits (UPC / EAN)..."
                  className="w-full min-h-[42px] bg-primary-900 border border-primary-700 focus:border-amber-400 rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-primary-500 focus:outline-none tabular-nums font-semibold"
                />
              </div>
              <button
                type="submit"
                disabled={!manualBarcode.trim() || isSearching}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-zinc-950 text-xs font-black uppercase tracking-wider whitespace-nowrap flex-shrink-0 transition-all active:scale-95"
              >
                Look Up
              </button>
            </form>
          </div>

          {/* Token Required Notice (Discogs database search requires a Personal Access Token) */}
          {!apiToken && (
            <div className="bg-primary-900/70 border border-amber-500/40 rounded-2xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Key className="w-4 h-4 text-amber-400 flex-shrink-0" />
                  <h3 className="text-xs font-black text-white uppercase tracking-wider">
                    Discogs Token Needed for Barcode Lookup
                  </h3>
                </div>
                <a
                  href="https://www.discogs.com/settings/developers"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] font-bold text-amber-300 hover:text-amber-200 underline underline-offset-2 flex items-center gap-1 whitespace-nowrap"
                >
                  Get Token <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <p className="text-xs text-primary-300 leading-relaxed">
                Discogs requires a free Personal Access Token to look up barcodes on discogs.com. Paste yours once to enable scanning:
              </p>
              <form onSubmit={handleTokenSubmit} className="flex gap-2">
                <input
                  type="password"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Paste Discogs Personal Access Token..."
                  className="flex-1 min-h-[42px] bg-primary-950 border border-primary-700 focus:border-amber-400 rounded-xl px-3 py-2 text-xs text-white placeholder-primary-600 focus:outline-none font-mono"
                />
                <button
                  type="submit"
                  disabled={!tokenInput.trim()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-zinc-950 text-xs font-black uppercase tracking-wider whitespace-nowrap"
                >
                  Save
                </button>
              </form>
            </div>
          )}

          {/* Lookup Progress / Error */}
          {isSearching && (
            <div className="bg-primary-900/60 border border-primary-800 rounded-2xl p-6 flex items-center justify-center gap-3 text-xs font-bold text-primary-200">
              <RefreshCw className="w-4 h-4 text-amber-400 animate-spin" />
              <span>Searching Discogs for barcode {activeBarcode}...</span>
            </div>
          )}

          {searchError && !isSearching && (
            <div className="bg-red-950/40 border border-red-800/60 rounded-2xl p-4 text-xs text-red-200 leading-relaxed">
              {searchError}
            </div>
          )}

          {/* Results: 1) Discogs Site Vinyl Result + 2) Matching Records in Collection */}
          {activeBarcode && !isSearching && !searchError && apiToken && (
            <div className="space-y-5">
              {/* Section 1: Main Discogs Result */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-black uppercase tracking-wider text-primary-300">
                    Discogs Site Result
                  </h3>
                  <span className="text-[11px] text-primary-400 tabular-nums">
                    {discogsResults.length}{' '}
                    {discogsResults.length === 1 ? 'release found' : 'releases found'}
                  </span>
                </div>

                {primaryResult ? (
                  <div className="bg-primary-900 border border-primary-700 rounded-2xl p-4 space-y-3 shadow-lg">
                    <div className="flex items-start gap-3.5">
                      <div className="w-20 h-20 rounded-xl bg-primary-950 border border-primary-800 overflow-hidden flex-shrink-0 flex items-center justify-center">
                        {primaryResult.coverImage && !failedCovers[primaryResult.id] ? (
                          <img
                            src={primaryResult.coverImage}
                            alt={primaryResult.albumTitle}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedCovers((prev) => ({ ...prev, [primaryResult.id]: true }))
                            }
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Disc3 className="w-8 h-8 text-primary-700" />
                        )}
                      </div>

                      <div className="flex-1 min-w-0 space-y-1">
                        <h4 className="text-base font-black text-white leading-snug">
                          {primaryResult.albumTitle}
                        </h4>
                        <p className="text-xs font-semibold text-primary-300 truncate">
                          {primaryResult.artist}
                        </p>
                        <p className="text-[11px] text-primary-400 leading-relaxed">
                          {[
                            primaryResult.year,
                            primaryResult.country,
                            primaryResult.formats.join(', '),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {(primaryResult.labels.length > 0 || primaryResult.catno) && (
                          <p className="text-[11px] text-primary-500 truncate">
                            {[primaryResult.labels[0], primaryResult.catno]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-primary-800">
                      <span className="text-[11px] text-primary-400 tabular-nums">
                        {typeof primaryResult.communityHave === 'number'
                          ? `${primaryResult.communityHave.toLocaleString()} have · ${(primaryResult.communityWant ?? 0).toLocaleString()} want`
                          : `Release #${primaryResult.id}`}
                      </span>
                      <a
                        href={primaryResult.discogsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 text-xs font-black uppercase tracking-wider flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <span>View on Discogs</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>

                    {secondaryResults.length > 0 && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => setShowMoreDiscogs((prev) => !prev)}
                          className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-primary-950/70 hover:bg-primary-950 border border-primary-800 text-xs font-bold text-primary-300 flex items-center justify-between"
                        >
                          <span>
                            {showMoreDiscogs
                              ? 'Hide other Discogs pressings'
                              : `Show ${secondaryResults.length} more Discogs pressings`}
                          </span>
                          {showMoreDiscogs ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </button>

                        {showMoreDiscogs && (
                          <div className="mt-2.5 space-y-2">
                            {secondaryResults.map((res) => (
                              <a
                                key={res.id}
                                href={res.discogsUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-primary-950/60 hover:bg-primary-950 border border-primary-800/80 transition-colors"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-bold text-white truncate">
                                    {res.albumTitle}
                                  </p>
                                  <p className="text-[11px] text-primary-400 truncate">
                                    {[res.artist, res.year, res.country, res.formats.join(', ')]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </p>
                                </div>
                                <ExternalLink className="w-3.5 h-3.5 text-primary-400 flex-shrink-0" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="bg-primary-900/50 border border-primary-800 rounded-2xl p-5 text-center space-y-1">
                    <p className="text-xs font-bold text-primary-200">
                      No vinyl releases found on Discogs for barcode {activeBarcode}
                    </p>
                    <p className="text-[11px] text-primary-400">
                      Double-check the digits or try scanning another side of the sleeve.
                    </p>
                  </div>
                )}
              </div>

              {/* Section 2: Matching Records in Your Collection */}
              <div className="space-y-3 border-t border-primary-800 pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-black uppercase tracking-wider text-primary-300 flex items-center gap-1.5">
                    <CheckCircle2
                      className={`w-4 h-4 ${
                        collectionMatches.length > 0 ? 'text-green-400' : 'text-primary-600'
                      }`}
                    />
                    <span>In Your Collection</span>
                  </h3>
                  <span className="text-[11px] text-primary-400 tabular-nums">
                    {collectionMatches.length}{' '}
                    {collectionMatches.length === 1 ? 'match' : 'matches'}
                  </span>
                </div>

                {collectionMatches.length > 0 ? (
                  <div className="space-y-2.5">
                    {collectionMatches.map(({ record, matchType }) => (
                      <div key={record.id} className="space-y-1">
                        <p className="text-[11px] font-semibold text-primary-400 px-1">
                          {matchType === 'exact'
                            ? 'Exact pressing match in your library'
                            : 'Different pressing of this release in your library'}
                        </p>
                        <RecordCard
                          record={record}
                          onClick={() => onSelectCollectionRecord(record)}
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="bg-primary-900/40 border border-primary-800 rounded-2xl p-4 text-xs text-primary-400 text-center">
                    Not in your collection yet.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
