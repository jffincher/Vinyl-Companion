'use client';

import { Capacitor } from '@capacitor/core';
import { isAppleTouchDevice } from './safeStorage';

export type DownloadResult = 'shared' | 'downloaded' | 'cancelled' | 'failed';

/**
 * Safely exports a CSV file on iPadOS/iOS Safari, Android, and desktop.
 * Uses the native Share Sheet on Apple touch devices / Capacitor to avoid
 * Safari's "WebKitBlobResource error 1", falls back to a UTF-8 data URI on
 * iPad/iPhone if sharing is unavailable, and delays blob revocation on desktop.
 */
export async function downloadCsvFile(
  csvContent: string,
  fileName: string,
  shareTitle = 'Vinyl Companion CSV Export'
): Promise<DownloadResult> {
  const bomContent = `\uFEFF${csvContent}`;

  let isNative = false;
  try {
    isNative = typeof window !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    isNative = false;
  }

  const isApple = isAppleTouchDevice();

  // Try native Share Sheet FIRST (before any other async work to keep iOS user gesture)
  if (
    (isNative || isApple) &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    try {
      const file = new File([bomContent], fileName, { type: 'text/csv;charset=utf-8' });
      const canShareFiles =
        typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] });
      if (canShareFiles) {
        await navigator.share({
          files: [file],
          title: shareTitle,
        });
        return 'shared';
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to safe fallback below
    }
  }

  // Fallback for iPad/iPhone without file-share support: data URI avoids WebKitBlobResource error 1
  if (isApple && bomContent.length <= 1_500_000) {
    try {
      const dataUrl = `data:text/csv;charset=utf-8,${encodeURIComponent(bomContent)}`;
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = fileName;
      link.rel = 'noopener';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        if (link.parentNode) link.parentNode.removeChild(link);
      }, 1000);
      return 'downloaded';
    } catch {
      // Fall through to blob fallback
    }
  }

  // Standard desktop / Android download with generous revoke delay so Safari never drops the blob
  try {
    const blob = new Blob([bomContent], { type: 'text/csv;charset=utf-8;' });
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
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke errors
      }
    }, 60_000);
    return 'downloaded';
  } catch {
    return 'failed';
  }
}
