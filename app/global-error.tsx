'use client';

import React, { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Vinyl Companion global error:', error);
  }, [error]);

  const isChunkError =
    error?.name === 'ChunkLoadError' ||
    /loading chunk|failed to fetch dynamically imported module|css chunk/i.test(
      error?.message || ''
    );

  const handleHardReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  return (
    <html lang="en">
      <body className="bg-[#1e0836] text-[#faf5ff] min-h-screen flex items-center justify-center p-6 font-sans antialiased">
        <div className="w-full max-w-sm bg-[#3b0764] border border-[#6b21a8] rounded-3xl p-6 text-center space-y-4 shadow-2xl">
          <h2 className="text-lg font-black text-white">
            {isChunkError ? 'Update Available' : 'Something went wrong'}
          </h2>
          <p className="text-xs text-[#e9d5ff] leading-relaxed">
            {isChunkError
              ? 'A newer version of Vinyl Companion was deployed. Reload the page to pick up the latest files.'
              : 'Vinyl Companion hit an unexpected snag while loading. Reload to recover cleanly—your Discogs account stays safe.'}
          </p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={handleHardReload}
              className="w-full min-h-[44px] bg-[#9333ea] hover:bg-[#a855f7] text-white rounded-xl px-4 py-2.5 text-xs font-black uppercase tracking-widest transition-colors"
            >
              Reload App
            </button>
            {!isChunkError && (
              <button
                type="button"
                onClick={() => reset()}
                className="w-full min-h-[44px] bg-[#1e0836] hover:bg-[#581c87] text-[#e9d5ff] border border-[#6b21a8] rounded-xl px-4 py-2.5 text-xs font-bold uppercase tracking-widest transition-colors"
              >
                Try Again
              </button>
            )}
          </div>
        </div>
      </body>
    </html>
  );
}
