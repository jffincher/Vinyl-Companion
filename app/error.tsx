'use client';

import React, { useEffect } from 'react';
import { RefreshCw, Disc3 } from 'lucide-react';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Vinyl Companion runtime error:', error);
  }, [error]);

  return (
    <div className="flex flex-col items-center justify-center min-h-[100dvh] w-full bg-primary-950 text-primary-100 p-6 safe-area-pt safe-area-pb safe-area-px">
      <div className="w-full max-w-sm bg-primary-900 border border-primary-800 rounded-3xl p-6 text-center space-y-4 shadow-2xl">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-primary-950 border border-primary-700 flex items-center justify-center">
          <Disc3 className="w-6 h-6 text-primary-400" />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-black text-white">Something went wrong</h2>
          <p className="text-xs text-primary-300 leading-relaxed">
            This view hit an unexpected snag. Tap below to reload it without losing your saved collection.
          </p>
        </div>
        <button
          type="button"
          onClick={() => reset()}
          className="w-full min-h-[44px] bg-primary-600 hover:bg-primary-500 text-white rounded-xl px-4 py-2.5 text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 transition-all active:scale-95"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Try Again</span>
        </button>
      </div>
    </div>
  );
}
