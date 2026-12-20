'use client';

import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { RecordItem } from '../types';
import { triggerHaptic } from '../services/haptics';
import { isAppleTouchDevice } from '../lib/safeStorage';
import { Download, Shuffle, ArrowLeftRight, LayoutGrid, Check, Image as ImageIcon, RefreshCw } from 'lucide-react';

interface CollageViewProps {
  collection: RecordItem[];
}

type SourceFilter = 'all' | 'vinyl' | 'picture_disc' | 'top_artists';
type OrderMode = 'shuffle' | 'newest' | 'artist' | 'year';
type GapPreset = 'none' | 'tight' | 'framed';
type BackdropTheme = 'plum' | 'black' | 'white';

interface GridPreset {
  label: string;
  rows: number;
  cols: number;
  note: string;
}

const GRID_PRESETS: GridPreset[] = [
  { label: '3 × 3', rows: 3, cols: 3, note: '9 sleeves' },
  { label: '4 × 4', rows: 4, cols: 4, note: '16 sleeves' },
  { label: '5 × 5', rows: 5, cols: 5, note: '25 sleeves' },
  { label: '6 × 10', rows: 6, cols: 10, note: '60 sleeves' },
  { label: '10 × 10', rows: 10, cols: 10, note: '100 sleeves' },
  { label: '22 × 55', rows: 22, cols: 55, note: '1,210 sleeves' },
];

const BACKDROPS: Record<BackdropTheme, { label: string; hex: string; textHex: string; tileBg: string; ringHex: string }> = {
  plum: { label: 'Plum', hex: '#110321', textHex: '#d8b4fe', tileBg: '#20073b', ringHex: '#7e22ce' },
  black: { label: 'Black', hex: '#09090b', textHex: '#e4e4e7', tileBg: '#18181b', ringHex: '#52525b' },
  white: { label: 'Gallery', hex: '#f8fafc', textHex: '#1e293b', tileBg: '#e2e8f0', ringHex: '#94a3b8' },
};

const MAX_GRID_DIMENSION = 100;
const MAX_CANVAS_EDGE = 7680;
const MAX_CANVAS_AREA = 48_000_000;
// iOS & iPadOS Safari enforce a hard ~16.7MP canvas backing-store ceiling
const IOS_MAX_CANVAS_EDGE = 4096;
const IOS_MAX_CANVAS_AREA = 16_000_000;

function computeExportMetrics(rows: number, cols: number, gapPreset: GapPreset, showCaption: boolean) {
  const isAppleMobile = isAppleTouchDevice();
  const maxEdge = isAppleMobile ? IOS_MAX_CANVAS_EDGE : MAX_CANVAS_EDGE;
  const maxArea = isAppleMobile ? IOS_MAX_CANVAS_AREA : MAX_CANVAS_AREA;
  const gapRatio = gapPreset === 'none' ? 0 : gapPreset === 'tight' ? 0.035 : 0.09;
  const maxDimension = Math.max(rows, cols);

  // Start with crisp tile resolution and clamp to keep huge grids (e.g. 22x55) within browser canvas limits
  let tileSize = maxDimension <= 5 ? 360 : maxDimension <= 12 ? 260 : maxDimension <= 25 ? 180 : 140;

  const computeDims = (tSize: number) => {
    const gap = gapPreset === 'none' ? 0 : Math.max(1, Math.round(tSize * gapRatio));
    const outerPad = gapPreset === 'none' ? 0 : gap * 2;
    const captionH = showCaption ? Math.max(44, Math.round(tSize * 0.45)) : 0;
    const width = cols * tSize + Math.max(0, cols - 1) * gap + outerPad * 2;
    const height = rows * tSize + Math.max(0, rows - 1) * gap + outerPad * 2 + captionH;
    return { tSize, gap, outerPad, captionH, width, height };
  };

  let metrics = computeDims(tileSize);
  while (
    tileSize > 32 &&
    (metrics.width > maxEdge ||
      metrics.height > maxEdge ||
      metrics.width * metrics.height > maxArea)
  ) {
    tileSize = Math.max(32, Math.floor(tileSize * 0.88));
    metrics = computeDims(tileSize);
  }

  return metrics;
}

function normalizeCoverUrl(url: string): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('http://')) {
    return trimmed.replace(/^http:\/\//i, 'https://');
  }
  return trimmed;
}

function getProxiedCoverUrl(url: string): string {
  const normalized = normalizeCoverUrl(url);
  if (!normalized) return '';
  if (normalized.startsWith('data:') || normalized.startsWith('/')) return normalized;
  return `/api/image-proxy?url=${encodeURIComponent(normalized)}`;
}

function loadImageElement(
  src: string,
  options?: { crossOrigin?: 'anonymous'; referrerPolicy?: ReferrerPolicy }
): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (options?.crossOrigin) {
      img.crossOrigin = options.crossOrigin;
    }
    if (options?.referrerPolicy) {
      img.referrerPolicy = options.referrerPolicy;
    }
    const timer = window.setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      resolve(null);
    }, 15000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

function drawFallbackTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  record: RecordItem | null,
  theme: (typeof BACKDROPS)[BackdropTheme]
) {
  ctx.fillStyle = theme.tileBg;
  ctx.fillRect(x, y, size, size);

  // Subtle concentric vinyl groove ring
  const cx = x + size / 2;
  const cy = y + size / 2;
  const radius = size * 0.34;

  ctx.save();
  ctx.strokeStyle = theme.ringHex;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = Math.max(1, size * 0.025);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.32, 0, Math.PI * 2);
  ctx.stroke();

  if (record && size >= 44) {
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = theme.textHex;
    const initials = (record.artist || record.title || '?')
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('');
    ctx.font = `700 ${Math.max(9, Math.round(size * 0.22))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials, cx, cy);
  }
  ctx.restore();
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  size: number
) {
  // Center-crop to a clean 1:1 square sleeve
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;

  const side = Math.min(iw, ih);
  const sx = (iw - side) / 2;
  const sy = (ih - side) / 2;
  ctx.drawImage(img, sx, sy, side, side, x, y, size, size);
}

export const CollageView: React.FC<CollageViewProps> = ({ collection }) => {
  const [rows, setRows] = useState<number>(4);
  const [cols, setCols] = useState<number>(4);
  const [rowsInput, setRowsInput] = useState<string>('4');
  const [colsInput, setColsInput] = useState<string>('4');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [selectedTopArtists, setSelectedTopArtists] = useState<string[]>([]);
  const [orderMode, setOrderMode] = useState<OrderMode>('shuffle');
  const [shuffleSeed, setShuffleSeed] = useState<number>(1);
  const [repeatToFill, setRepeatToFill] = useState<boolean>(true);
  const [gapPreset, setGapPreset] = useState<GapPreset>('tight');
  const [backdrop, setBackdrop] = useState<BackdropTheme>('plum');
  const [showCaption, setShowCaption] = useState<boolean>(false);

  const [loadedCount, setLoadedCount] = useState<number>(0);
  const [totalUniqueCovers, setTotalUniqueCovers] = useState<number>(0);
  const [failedCount, setFailedCount] = useState<number>(0);
  const [isLoadingCovers, setIsLoadingCovers] = useState<boolean>(false);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const exportSafeCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const previewOnlyCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());

  const showStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    setTimeout(() => {
      setStatusMessage((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  const safeCollection = useMemo(
    () =>
      Array.isArray(collection)
        ? collection.filter((item): item is RecordItem => Boolean(item && typeof item === 'object'))
        : [],
    [collection]
  );

  const getSafeArtistName = (item: RecordItem) => {
    const raw = typeof item.artist === 'string' ? item.artist.trim() : '';
    return raw || 'Unknown Artist';
  };

  const top10Artists = useMemo(() => {
    const counts = new Map<string, { count: number; withCoversCount: number }>();
    for (const item of safeCollection) {
      const artist = getSafeArtistName(item);
      const prev = counts.get(artist) || { count: 0, withCoversCount: 0 };
      const hasCover = Boolean(item.coverImage && item.coverImage.trim());
      counts.set(artist, {
        count: prev.count + 1,
        withCoversCount: prev.withCoversCount + (hasCover ? 1 : 0),
      });
    }
    const entries = Array.from(counts.entries()).map(([name, info]) => ({
      name,
      count: info.count,
      withCoversCount: info.withCoversCount,
    }));
    const nonUnknown = entries.filter((e) => e.name.toLowerCase() !== 'unknown artist');
    const source = nonUnknown.length > 0 ? nonUnknown : entries;
    return source
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 10);
  }, [safeCollection]);

  // Keep selectedTopArtists valid when collection updates
  useEffect(() => {
    if (sourceFilter !== 'top_artists') return;
    const validNames = new Set(top10Artists.map((a) => a.name));
    setSelectedTopArtists((prev) => prev.filter((name) => validNames.has(name)));
  }, [top10Artists, sourceFilter]);

  const selectedArtistSet = useMemo(() => new Set(selectedTopArtists), [selectedTopArtists]);

  const filteredRecords = useMemo(() => {
    let list = safeCollection;

    if (sourceFilter === 'picture_disc') {
      list = list.filter((r) => (r.format || '').toLowerCase().includes('picture disc'));
    } else if (sourceFilter === 'vinyl') {
      list = list.filter((r) => {
        const f = (r.format || '').toLowerCase();
        const isVinyl = f.includes('vinyl') || f.includes('lp') || f.includes('7"') || f.includes('12"') || f.includes('10"');
        const isDigitalOrCD = f.includes('cd') || f.includes('cassette') || f.includes('digital');
        return isVinyl && !isDigitalOrCD;
      });
    } else if (sourceFilter === 'top_artists') {
      if (selectedArtistSet.size === 0) {
        return [];
      }
      list = list.filter((r) => selectedArtistSet.has(getSafeArtistName(r)));
    }

    // Prefer records that actually have cover artwork
    const withCovers = list.filter((r) => Boolean(r.coverImage && r.coverImage.trim()));
    return withCovers.length > 0 ? withCovers : list;
  }, [safeCollection, sourceFilter, selectedArtistSet]);

  const orderedRecords = useMemo(() => {
    const base = [...filteredRecords];
    if (orderMode === 'newest') {
      return base.sort((a, b) => (b.addedDate || '').localeCompare(a.addedDate || ''));
    }
    if (orderMode === 'artist') {
      return base.sort((a, b) => getSafeArtistName(a).localeCompare(getSafeArtistName(b)));
    }
    if (orderMode === 'year') {
      return base.sort((a, b) => (b.year || 0) - (a.year || 0));
    }

    // Deterministic seeded Fisher-Yates shuffle for smooth reactivity
    let seed = shuffleSeed * 2654435761;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    for (let i = base.length - 1; i > 0; i--) {
      const j = Math.floor(nextRand() * (i + 1));
      [base[i], base[j]] = [base[j], base[i]];
    }
    return base;
  }, [filteredRecords, orderMode, shuffleSeed]);

  const totalCells = rows * cols;

  // Build exact cell assignments (wrapping cleanly when repeatToFill is enabled, e.g., 22x55 = 1210 cells)
  const cellRecords = useMemo<(RecordItem | null)[]>(() => {
    if (orderedRecords.length === 0) {
      return Array.from({ length: totalCells }, () => null);
    }

    const cells: (RecordItem | null)[] = new Array(totalCells);
    for (let i = 0; i < totalCells; i++) {
      if (i < orderedRecords.length) {
        cells[i] = orderedRecords[i];
      } else if (repeatToFill) {
        // Offset each cycle slightly on large grids so repeating columns/rows look organic
        const cycle = Math.floor(i / orderedRecords.length);
        const idx = (i + cycle * 3) % orderedRecords.length;
        cells[i] = orderedRecords[idx];
      } else {
        cells[i] = null;
      }
    }
    return cells;
  }, [orderedRecords, totalCells, repeatToFill]);

  const uniqueUrls = useMemo(() => {
    const urls = new Set<string>();
    for (let i = 0; i < cellRecords.length; i++) {
      const rec = cellRecords[i];
      if (rec?.coverImage) {
        urls.add(rec.coverImage);
      }
    }
    return Array.from(urls);
  }, [cellRecords]);

  const exportMetrics = useMemo(
    () => computeExportMetrics(rows, cols, gapPreset, showCaption),
    [rows, cols, gapPreset, showCaption]
  );

  // Render canvas from cached sleeve images
  const paintCanvas = useCallback(
    (
      canvas: HTMLCanvasElement,
      targetRows: number,
      targetCols: number,
      metrics: ReturnType<typeof computeExportMetrics>,
      allowPreviewOnly: boolean
    ) => {
      canvas.width = metrics.width;
      canvas.height = metrics.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const theme = BACKDROPS[backdrop];
      ctx.fillStyle = theme.hex;
      ctx.fillRect(0, 0, metrics.width, metrics.height);

      for (let r = 0; r < targetRows; r++) {
        for (let c = 0; c < targetCols; c++) {
          const idx = r * targetCols + c;
          const record = cellRecords[idx] || null;
          const x = metrics.outerPad + c * (metrics.tSize + metrics.gap);
          const y = metrics.outerPad + r * (metrics.tSize + metrics.gap);

          if (!record) {
            drawFallbackTile(ctx, x, y, metrics.tSize, null, theme);
            continue;
          }

          const cached = record.coverImage
            ? exportSafeCacheRef.current.get(record.coverImage) ||
              (allowPreviewOnly ? previewOnlyCacheRef.current.get(record.coverImage) : undefined)
            : undefined;
          if (cached) {
            drawCoverImage(ctx, cached, x, y, metrics.tSize);
          } else {
            drawFallbackTile(ctx, x, y, metrics.tSize, record, theme);
          }
        }
      }

      if (showCaption && metrics.captionH > 0) {
        const fontSize = Math.max(12, Math.round(metrics.captionH * 0.4));
        ctx.fillStyle = theme.textHex;
        ctx.font = `700 ${fontSize}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const artistSuffix =
          sourceFilter === 'top_artists' && selectedTopArtists.length > 0
            ? selectedTopArtists.length === 1
              ? ` · ${selectedTopArtists[0]}`
              : ` · Top Artists (${selectedTopArtists.length})`
            : '';
        const label = `Vinyl Companion${artistSuffix} · ${targetRows} × ${targetCols} Collage (${totalCells.toLocaleString()} sleeves)`;
        ctx.fillText(label, metrics.width / 2, metrics.height - metrics.captionH / 2);
      }
    },
    [backdrop, cellRecords, showCaption, totalCells, sourceFilter, selectedTopArtists]
  );

  const repaintPreview = useCallback(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;

    // Preview scales to max ~1100px wide for ultra-fast interactive rendering even on 22x55
    const maxDim = Math.max(rows, cols);
    const previewTileSize = Math.max(12, Math.min(120, Math.floor(1100 / maxDim)));
    const gapRatio = gapPreset === 'none' ? 0 : gapPreset === 'tight' ? 0.035 : 0.09;
    const gap = gapPreset === 'none' ? 0 : Math.max(1, Math.round(previewTileSize * gapRatio));
    const outerPad = gapPreset === 'none' ? 0 : gap * 2;
    const captionH = showCaption ? Math.max(24, Math.round(previewTileSize * 0.45)) : 0;
    const previewMetrics = {
      tSize: previewTileSize,
      gap,
      outerPad,
      captionH,
      width: cols * previewTileSize + Math.max(0, cols - 1) * gap + outerPad * 2,
      height: rows * previewTileSize + Math.max(0, rows - 1) * gap + outerPad * 2 + captionH,
    };

    paintCanvas(canvas, rows, cols, previewMetrics, true);
  }, [rows, cols, gapPreset, showCaption, paintCanvas]);

  // Load any uncached unique sleeve images via same-origin proxy, with CORS and direct preview fallbacks
  useEffect(() => {
    let cancelled = false;
    setTotalUniqueCovers(uniqueUrls.length);

    const countLoaded = () =>
      uniqueUrls.filter(
        (u) => exportSafeCacheRef.current.has(u) || previewOnlyCacheRef.current.has(u)
      ).length;

    setLoadedCount(countLoaded());
    setFailedCount(0);
    repaintPreview();

    // Retry any URL not yet cached as export-safe
    const pending = uniqueUrls.filter((u) => !exportSafeCacheRef.current.has(u));
    if (pending.length === 0) {
      setIsLoadingCovers(false);
      return;
    }

    setIsLoadingCovers(true);

    const loadSingle = async (rawUrl: string): Promise<boolean> => {
      const normalized = normalizeCoverUrl(rawUrl);
      if (!normalized) return false;

      // 1. Primary: same-origin proxy (canvas export-safe, handles Discogs/CDN)
      const proxiedImg = await loadImageElement(getProxiedCoverUrl(normalized));
      if (proxiedImg) {
        exportSafeCacheRef.current.set(rawUrl, proxiedImg);
        previewOnlyCacheRef.current.delete(rawUrl);
        return true;
      }

      if (cancelled) return false;

      // 2. Fallback: direct browser load with anonymous CORS (canvas export-safe when host sends CORS)
      if (!normalized.startsWith('/')) {
        const corsImg = await loadImageElement(normalized, {
          crossOrigin: 'anonymous',
          referrerPolicy: 'no-referrer',
        });
        if (corsImg) {
          exportSafeCacheRef.current.set(rawUrl, corsImg);
          previewOnlyCacheRef.current.delete(rawUrl);
          return true;
        }
      }

      if (cancelled) return false;

      // 3. Visual preview fallback: direct load without CORS if not yet cached for preview
      if (!previewOnlyCacheRef.current.has(rawUrl) && !normalized.startsWith('/')) {
        const previewImg = await loadImageElement(normalized, {
          referrerPolicy: 'no-referrer',
        });
        if (previewImg) {
          previewOnlyCacheRef.current.set(rawUrl, previewImg);
          return true;
        }
      }

      return previewOnlyCacheRef.current.has(rawUrl);
    };

    const loadBatch = async () => {
      const CONCURRENCY = 6;
      let cursor = 0;
      let failures = 0;

      const worker = async () => {
        while (!cancelled && cursor < pending.length) {
          const url = pending[cursor++];
          const ok = await loadSingle(url);
          if (!ok && !cancelled) {
            failures += 1;
          }
          if (!cancelled) {
            setLoadedCount(countLoaded());
            setFailedCount(failures);
            repaintPreview();
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pending.length) }, worker));
      if (!cancelled) {
        setIsLoadingCovers(false);
      }
    };

    loadBatch();

    return () => {
      cancelled = true;
    };
  }, [uniqueUrls, repaintPreview, reloadNonce]);

  // Repaint preview whenever visual options change
  useEffect(() => {
    repaintPreview();
  }, [repaintPreview]);

  const applyPreset = (preset: GridPreset) => {
    triggerHaptic('selection');
    setRows(preset.rows);
    setCols(preset.cols);
    setRowsInput(String(preset.rows));
    setColsInput(String(preset.cols));
  };

  const handleDimensionChange = (axis: 'rows' | 'cols', rawVal: string) => {
    const digitsOnly = rawVal.replace(/[^\d]/g, '').slice(0, 3);
    if (axis === 'rows') setRowsInput(digitsOnly);
    else setColsInput(digitsOnly);

    const parsed = parseInt(digitsOnly, 10);
    if (!Number.isNaN(parsed) && parsed >= 1) {
      const clamped = Math.min(MAX_GRID_DIMENSION, parsed);
      if (axis === 'rows') setRows(clamped);
      else setCols(clamped);
    }
  };

  const handleDimensionBlur = (axis: 'rows' | 'cols') => {
    const raw = axis === 'rows' ? rowsInput : colsInput;
    const parsed = parseInt(raw, 10);
    const clamped = Number.isNaN(parsed) || parsed < 1 ? 1 : Math.min(MAX_GRID_DIMENSION, parsed);
    if (axis === 'rows') {
      setRows(clamped);
      setRowsInput(String(clamped));
    } else {
      setCols(clamped);
      setColsInput(String(clamped));
    }
  };

  const handleSwapDimensions = () => {
    triggerHaptic('light');
    setRows(cols);
    setCols(rows);
    setRowsInput(String(cols));
    setColsInput(String(rows));
  };

  const handleDownloadJpg = async () => {
    if (isExporting) return;
    triggerHaptic('medium');
    setIsExporting(true);

    try {
      const exportCanvas = document.createElement('canvas');
      paintCanvas(exportCanvas, rows, cols, exportMetrics, false);

      const blob = await new Promise<Blob | null>((resolve) =>
        exportCanvas.toBlob(resolve, 'image/jpeg', 0.92)
      );

      if (!blob) {
        throw new Error('Could not encode JPEG file on this device.');
      }

      const slug =
        sourceFilter === 'top_artists' && selectedTopArtists.length > 0
          ? selectedTopArtists.length === 1
            ? `-${selectedTopArtists[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'artist'}`
            : '-top-artists'
          : '';
      const fileName = `vinyl-companion-collage${slug}-${rows}x${cols}.jpg`;

      if (
        (Capacitor.isNativePlatform() || isAppleTouchDevice()) &&
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function'
      ) {
        try {
          const file = new File([blob], fileName, { type: 'image/jpeg' });
          if (!navigator.canShare || navigator.canShare({ files: [file] })) {
            await navigator.share({
              files: [file],
              title: 'Vinyl Companion Sleeve Collage',
            });
            triggerHaptic('success');
            showStatus(`Prepared ${rows}×${cols} sleeve collage (${exportMetrics.width}×${exportMetrics.height} px).`);
            return;
          }
        } catch (shareErr: unknown) {
          if (shareErr instanceof Error && shareErr.name === 'AbortError') {
            showStatus('Save cancelled.');
            return;
          }
          // Fall through to standard anchor download if Share Sheet is unavailable
        }
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.rel = 'noopener';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        if (link.parentNode) link.parentNode.removeChild(link);
      }, 1000);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);

      triggerHaptic('success');
      showStatus(
        `Saved ${rows}×${cols} sleeve collage (${exportMetrics.width}×${exportMetrics.height} px) as JPG.`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to export JPG collage.';
      showStatus(msg);
    } finally {
      setIsExporting(false);
    }
  };

  const isLoadingImages = isLoadingCovers && loadedCount < totalUniqueCovers;

  return (
    <div className="p-4 sm:p-6 safe-area-px pb-24 space-y-5 animate-fade-in bg-primary-950 text-primary-100">
      {/* Header Title & Metrics */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-black text-white tracking-tight">Sleeve Collage</h2>
          <p className="text-xs text-primary-400 mt-0.5 tabular-nums">
            {rows} rows × {cols} cols · {totalCells.toLocaleString()} sleeves · {exportMetrics.width} × {exportMetrics.height} px
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            setOrderMode('shuffle');
            setShuffleSeed((s) => s + 1);
          }}
          className="min-h-[44px] px-3.5 py-2 rounded-xl bg-primary-900 hover:bg-primary-800 border border-primary-800 text-primary-200 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-all"
        >
          <Shuffle className="w-3.5 h-3.5 text-purple-400" />
          <span>Shuffle</span>
        </button>
      </div>

      {/* Status Toast */}
      {statusMessage && (
        <div className="bg-primary-900 border border-purple-500/50 text-purple-100 text-xs font-semibold px-4 py-3 rounded-2xl flex items-center gap-2.5 shadow-lg animate-fade-in">
          <Check className="w-4 h-4 text-green-400 flex-shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Live Collage Preview Frame */}
      <div className="bg-primary-900/60 border border-primary-800 rounded-2xl p-3 space-y-2.5">
        <div className="flex items-center justify-between text-xs text-primary-400 px-1 gap-2">
          <span className="font-semibold flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 text-purple-400" />
            Live Preview
          </span>
          <div className="flex items-center gap-2">
            {!isLoadingImages && failedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setReloadNonce((n) => n + 1);
                }}
                className="text-[11px] font-bold text-purple-300 hover:text-white flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                Retry ({failedCount})
              </button>
            )}
            <span className="tabular-nums text-[11px] text-primary-400">
              {isLoadingImages
                ? `Loading covers ${loadedCount}/${totalUniqueCovers}`
                : `${loadedCount}/${uniqueUrls.length} covers ready`}
            </span>
          </div>
        </div>

        <div className="w-full max-h-[300px] sm:max-h-[420px] min-h-[150px] bg-primary-950 rounded-xl border border-primary-800/80 flex items-center justify-center p-2 overflow-hidden">
          <canvas
            ref={previewCanvasRef}
            className="max-w-full max-h-[280px] sm:max-h-[400px] w-auto h-auto rounded shadow-xl object-contain"
          />
        </div>
      </div>

      {/* Grid Dimensions: Presets & Custom Rows × Columns */}
      <div className="bg-primary-900/50 border border-primary-800 rounded-2xl p-4 space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-primary-200 flex items-center gap-1.5">
            <LayoutGrid className="w-3.5 h-3.5 text-purple-400" />
            Grid Size (Rows × Columns)
          </span>
          <span className="text-[11px] text-primary-400 tabular-nums">Max 100 × 100</span>
        </div>

        {/* Preset Buttons */}
        <div className="grid grid-cols-3 gap-2">
          {GRID_PRESETS.map((preset) => {
            const active = rows === preset.rows && cols === preset.cols;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyPreset(preset)}
                className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-center transition-all active:scale-95 ${
                  active
                    ? 'bg-primary-600 border-purple-400 text-white shadow-md'
                    : 'bg-primary-950 border-primary-800 text-primary-300 hover:border-primary-700'
                }`}
              >
                <span className="block text-xs font-black tabular-nums whitespace-nowrap">
                  {preset.label}
                </span>
                <span className="block text-[10px] opacity-75 tabular-nums whitespace-nowrap">
                  {preset.note}
                </span>
              </button>
            );
          })}
        </div>

        {/* Custom Numeric Entry: e.g. 22 by 55 */}
        <div className="flex items-end gap-2 pt-1">
          <div className="flex-1 space-y-1">
            <label htmlFor="collage-rows" className="block text-[11px] font-semibold text-primary-400">
              Rows
            </label>
            <input
              id="collage-rows"
              type="text"
              inputMode="numeric"
              value={rowsInput}
              onChange={(e) => handleDimensionChange('rows', e.target.value)}
              onBlur={() => handleDimensionBlur('rows')}
              placeholder="22"
              className="w-full min-h-[44px] bg-primary-950 border border-primary-700 focus:border-purple-400 rounded-xl px-3.5 py-2 text-sm font-bold text-white tabular-nums focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={handleSwapDimensions}
            title="Swap rows and columns"
            aria-label="Swap rows and columns"
            className="min-h-[44px] min-w-[44px] bg-primary-950 hover:bg-primary-800 border border-primary-800 rounded-xl flex items-center justify-center text-primary-300 active:scale-95 transition-all flex-shrink-0"
          >
            <ArrowLeftRight className="w-4 h-4" />
          </button>

          <div className="flex-1 space-y-1">
            <label htmlFor="collage-cols" className="block text-[11px] font-semibold text-primary-400">
              Columns
            </label>
            <input
              id="collage-cols"
              type="text"
              inputMode="numeric"
              value={colsInput}
              onChange={(e) => handleDimensionChange('cols', e.target.value)}
              onBlur={() => handleDimensionBlur('cols')}
              placeholder="55"
              className="w-full min-h-[44px] bg-primary-950 border border-primary-700 focus:border-purple-400 rounded-xl px-3.5 py-2 text-sm font-bold text-white tabular-nums focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Sleeves Source & Style Options */}
      <div className="bg-primary-900/50 border border-primary-800 rounded-2xl p-4 space-y-4">
        <div className="space-y-2.5">
          <span className="block text-xs font-bold text-primary-200">Sleeves to Include</span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-primary-950 p-1 rounded-xl border border-primary-800">
            {(
              [
                { id: 'all', label: 'All Covers' },
                { id: 'vinyl', label: 'Vinyl Only' },
                { id: 'picture_disc', label: 'Picture Discs' },
                { id: 'top_artists', label: 'Top 10 Artists' },
              ] as { id: SourceFilter; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  setSourceFilter(opt.id);
                  if (opt.id === 'top_artists' && selectedTopArtists.length === 0 && top10Artists.length > 0) {
                    setSelectedTopArtists(top10Artists.map((a) => a.name));
                  }
                }}
                className={`min-h-[40px] px-2 rounded-lg text-[11px] font-bold whitespace-nowrap transition-all ${
                  sourceFilter === opt.id
                    ? 'bg-primary-600 text-white shadow-sm'
                    : 'text-primary-400 hover:text-primary-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {sourceFilter === 'top_artists' && (
            <div className="bg-primary-950 border border-primary-800 rounded-xl p-3 space-y-2.5 animate-fade-in">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-primary-300 font-semibold">
                  <span>
                    {selectedTopArtists.length} of {top10Artists.length} artists selected
                  </span>
                  <span className="text-primary-500 ml-1.5 tabular-nums">
                    ({filteredRecords.length} {filteredRecords.length === 1 ? 'sleeve' : 'sleeves'})
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setSelectedTopArtists(top10Artists.map((a) => a.name));
                    }}
                    className="px-2.5 py-1 rounded-lg bg-primary-900 hover:bg-primary-800 border border-primary-700 text-[10px] font-black uppercase tracking-wider text-purple-300 transition-colors"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setSelectedTopArtists([]);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-primary-900 hover:bg-primary-800 border border-primary-800 text-[10px] font-black uppercase tracking-wider text-primary-400 hover:text-primary-200 transition-colors"
                  >
                    Clear
                  </button>
                </div>
              </div>

              {top10Artists.length === 0 ? (
                <p className="text-xs text-primary-500 py-2 text-center">
                  No artists found in your collection yet.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-60 overflow-y-auto pr-0.5">
                  {top10Artists.map((artist, idx) => {
                    const isSelected = selectedArtistSet.has(artist.name);
                    return (
                      <button
                        key={artist.name}
                        type="button"
                        onClick={() => {
                          triggerHaptic('selection');
                          setSelectedTopArtists((prev) =>
                            prev.includes(artist.name)
                              ? prev.filter((name) => name !== artist.name)
                              : [...prev, artist.name]
                          );
                        }}
                        className={`min-h-[42px] w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-left transition-all active:scale-[0.98] ${
                          isSelected
                            ? 'bg-primary-600/30 border-purple-400/70 text-white shadow-sm'
                            : 'bg-primary-900/60 border-primary-800 text-primary-300 hover:border-primary-700'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 border text-[10px] font-black ${
                              isSelected
                                ? 'bg-purple-500 border-purple-300 text-white'
                                : 'bg-primary-950 border-primary-700 text-primary-500'
                            }`}
                          >
                            {isSelected ? <Check className="w-3 h-3" /> : idx + 1}
                          </span>
                          <span className="text-xs font-bold truncate">{artist.name}</span>
                        </div>
                        <span
                          className={`text-[10px] font-black tabular-nums px-1.5 py-0.5 rounded-md flex-shrink-0 ${
                            isSelected
                              ? 'bg-purple-500/30 text-purple-200'
                              : 'bg-primary-950 text-primary-500'
                          }`}
                        >
                          {artist.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {top10Artists.length > 0 && selectedTopArtists.length === 0 && (
                <p className="text-[11px] text-amber-300 font-semibold">
                  Tap one or more artists above to include their sleeves in your collage.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <span className="block text-xs font-bold text-primary-200">Order</span>
          <div className="grid grid-cols-4 gap-1.5 bg-primary-950 p-1 rounded-xl border border-primary-800">
            {(
              [
                { id: 'shuffle', label: 'Shuffle' },
                { id: 'newest', label: 'Newest' },
                { id: 'artist', label: 'Artist' },
                { id: 'year', label: 'Year' },
              ] as { id: OrderMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  setOrderMode(opt.id);
                }}
                className={`min-h-[40px] px-2 rounded-lg text-[11px] font-bold whitespace-nowrap transition-all ${
                  orderMode === opt.id
                    ? 'bg-primary-600 text-white shadow-sm'
                    : 'text-primary-400 hover:text-primary-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <span className="block text-xs font-bold text-primary-200">Spacing</span>
            <div className="grid grid-cols-3 gap-1 bg-primary-950 p-1 rounded-xl border border-primary-800">
              {(
                [
                  { id: 'none', label: 'None' },
                  { id: 'tight', label: 'Tight' },
                  { id: 'framed', label: 'Wide' },
                ] as { id: GapPreset; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setGapPreset(opt.id);
                  }}
                  className={`min-h-[38px] px-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition-all ${
                    gapPreset === opt.id
                      ? 'bg-primary-600 text-white shadow-sm'
                      : 'text-primary-400 hover:text-primary-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-bold text-primary-200">Backdrop</span>
            <div className="grid grid-cols-3 gap-1 bg-primary-950 p-1 rounded-xl border border-primary-800">
              {(Object.keys(BACKDROPS) as BackdropTheme[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setBackdrop(key);
                  }}
                  className={`min-h-[38px] px-1 rounded-lg text-[11px] font-bold whitespace-nowrap transition-all ${
                    backdrop === key
                      ? 'bg-primary-600 text-white shadow-sm'
                      : 'text-primary-400 hover:text-primary-200'
                  }`}
                >
                  {BACKDROPS[key].label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Repeat & Caption Toggles */}
        <div className="flex flex-col gap-2 pt-1">
          {totalCells > orderedRecords.length && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                setRepeatToFill((prev) => !prev);
              }}
              className="min-h-[44px] w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-primary-950 border border-primary-800 text-left"
            >
              <div>
                <span className="block text-xs font-bold text-primary-200">Repeat Sleeves to Fill Grid</span>
                <span className="block text-[11px] text-primary-400">
                  Cycles {orderedRecords.length} covers across {totalCells.toLocaleString()} slots
                </span>
              </div>
              <span
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap ${
                  repeatToFill ? 'bg-primary-600 text-white' : 'bg-primary-900 text-primary-400'
                }`}
              >
                {repeatToFill ? 'On' : 'Off'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              triggerHaptic('selection');
              setShowCaption((prev) => !prev);
            }}
            className="min-h-[44px] w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-primary-950 border border-primary-800 text-left"
          >
            <div>
              <span className="block text-xs font-bold text-primary-200">Include Footer Label</span>
              <span className="block text-[11px] text-primary-400">
                Adds grid size &amp; sleeve count below the artwork
              </span>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap ${
                showCaption ? 'bg-primary-600 text-white' : 'bg-primary-900 text-primary-400'
              }`}
            >
              {showCaption ? 'On' : 'Off'}
            </span>
          </button>
        </div>
      </div>

      {/* Primary Download Action */}
      <button
        type="button"
        onClick={handleDownloadJpg}
        disabled={isExporting || safeCollection.length === 0 || (sourceFilter === 'top_artists' && selectedTopArtists.length === 0)}
        className="w-full min-h-[48px] bg-primary-600 hover:bg-primary-500 disabled:opacity-50 text-white font-black py-4 px-5 rounded-2xl transition-all shadow-xl shadow-primary-900/30 active:scale-[0.98] flex items-center justify-center gap-2.5 text-sm tracking-wide"
      >
        <Download className="w-4 h-4" />
        <span>
          {isExporting
            ? 'Generating JPG...'
            : `Download ${rows} × ${cols} Collage (.jpg)`}
        </span>
      </button>
    </div>
  );
};
