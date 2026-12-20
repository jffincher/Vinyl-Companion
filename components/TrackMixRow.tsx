'use client';

import React, { useState, useEffect } from 'react';
import { Disc3 } from 'lucide-react';
import { MixTrack } from '../types';
import { formatDiscogsSidePosition } from '../lib/tracklistCache';
import { triggerHaptic } from '../services/haptics';

interface TrackMixRowProps {
  index: number;
  mixTrack: MixTrack;
  startTimeLabel: string | null;
  onSelectRecord?: () => void;
}

export const TrackMixRow: React.FC<TrackMixRowProps> = ({
  index,
  mixTrack,
  startTimeLabel,
  onSelectRecord,
}) => {
  const [imgError, setImgError] = useState(false);
  const { record } = mixTrack;

  useEffect(() => {
    setImgError(false);
  }, [record.id, record.coverImage]);

  const { sideLabel, positionLabel } = formatDiscogsSidePosition(mixTrack.trackPosition);
  const hasDuration = Boolean(mixTrack.trackDuration && mixTrack.trackDuration.trim());

  const handleClick = () => {
    if (onSelectRecord) {
      triggerHaptic('light');
      onSelectRecord();
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className="w-full text-left group bg-primary-900 hover:bg-primary-800/80 border border-primary-800 hover:border-purple-500/40 rounded-2xl p-3 flex items-center gap-3 transition-all active:scale-[0.99]"
    >
      {/* Sequence number + verified start timestamp */}
      <div className="flex flex-col items-center justify-center w-9 sm:w-10 flex-shrink-0">
        <span className="text-xs font-black text-purple-400 tabular-nums">
          {String(index + 1).padStart(2, '0')}
        </span>
        {startTimeLabel && (
          <span className="text-[9px] font-bold text-primary-500 tabular-nums mt-0.5">
            {startTimeLabel}
          </span>
        )}
      </div>

      {/* Sleeve artwork */}
      <div className="w-12 h-12 sm:w-14 sm:h-14 flex-shrink-0 rounded-xl overflow-hidden bg-primary-950 border border-primary-800 flex items-center justify-center">
        {imgError || !record.coverImage ? (
          <Disc3 className="w-6 h-6 text-primary-700" />
        ) : (
          <img
            src={record.coverImage}
            alt={record.title || 'Album cover'}
            className="w-full h-full object-cover"
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
          />
        )}
      </div>

      {/* Track metadata (verbatim from Discogs) */}
      <div className="flex-1 min-w-0 space-y-0.5">
        <div className="flex items-start justify-between gap-2">
          <h4 className="text-sm sm:text-[15px] font-black text-white leading-snug truncate">
            {mixTrack.trackTitle}
          </h4>
          <span
            className={`text-[11px] font-black tabular-nums whitespace-nowrap flex-shrink-0 ${
              hasDuration ? 'text-primary-200' : 'text-primary-600'
            }`}
          >
            {hasDuration ? mixTrack.trackDuration : '—:—'}
          </span>
        </div>

        <p className="text-xs text-primary-300 font-semibold truncate">
          {record.artist || 'Unknown Artist'}
          <span className="text-primary-500 font-medium">
            {' '}· {record.title || 'Untitled Release'}
          </span>
        </p>

        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {record.year > 0 && (
            <span className="text-[9px] font-black uppercase tracking-wider bg-primary-950 text-primary-300 px-1.5 py-0.5 rounded border border-primary-800 tabular-nums">
              {record.year}
            </span>
          )}
          {sideLabel && (
            <span className="text-[9px] font-black uppercase tracking-wider bg-purple-950/60 text-purple-200 px-1.5 py-0.5 rounded border border-purple-500/40">
              {sideLabel}
            </span>
          )}
          {positionLabel && (
            <span className="text-[9px] font-black uppercase tracking-wider bg-primary-950 text-primary-400 px-1.5 py-0.5 rounded border border-primary-800">
              Track {positionLabel}
            </span>
          )}
          {!hasDuration && (
            <span className="text-[9px] font-bold text-primary-600">
              No duration on Discogs
            </span>
          )}
          {mixTrack.flowNote && (
            <span className="text-[9px] font-semibold text-purple-300/80 italic truncate max-w-[180px]">
              {mixTrack.flowNote}
            </span>
          )}
        </div>
      </div>
    </button>
  );
};
