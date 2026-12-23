import React, { useState, useEffect } from 'react';
import { Disc3 } from 'lucide-react';
import { RecordItem } from '../types';
import { triggerHaptic } from '../services/haptics';

interface RecordCardProps {
  record: RecordItem;
  onClick?: () => void;
  trackTitle?: string;
  trackPosition?: string;
}

export const RecordCard: React.FC<RecordCardProps> = ({ record, onClick, trackTitle, trackPosition }) => {
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    setImageError(false);
  }, [record.id, record.coverImage]);

  const handleImageError = () => {
    setImageError(true);
  };

  const handleClick = () => {
    if (onClick) {
      triggerHaptic('light');
      onClick();
    }
  };

  return (
    <div 
      onClick={handleClick}
      className={`group bg-primary-900 rounded-2xl p-3 flex items-center gap-4 shadow-sm border border-primary-800 transition-all duration-200 ${onClick ? 'cursor-pointer hover:bg-primary-800/80 hover:border-primary-500/30 active:scale-[0.98]' : ''}`}
    >
      <div className="w-16 h-16 flex-shrink-0 rounded-xl overflow-hidden bg-primary-950 relative flex items-center justify-center border border-primary-800">
         {imageError || !record.coverImage ? (
           <Disc3 className="w-8 h-8 text-primary-800 animate-[spin_10s_linear_infinite]" />
         ) : (
           <img 
              src={record.coverImage} 
              alt={record.title} 
              className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-110"
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={handleImageError}
           />
         )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex justify-between items-start gap-2">
          <h3 className="text-primary-100 font-bold truncate text-base leading-tight flex-1">
            {trackTitle ? (
              <>
                <span className="text-white">{trackTitle}</span>
                <span className="text-primary-500/60 font-medium ml-2">— {record.title}</span>
              </>
            ) : (
              record.title
            )}
          </h3>
          {(trackPosition || (record.totalDurationSeconds && record.totalDurationSeconds > 0)) && (
            <div className="flex flex-col items-end gap-1">
              {record.totalDurationSeconds && record.totalDurationSeconds > 0 && (
                <span className="text-[10px] font-black text-primary-400 whitespace-nowrap">
                  {Math.floor(record.totalDurationSeconds / 60)}:{(record.totalDurationSeconds % 60).toString().padStart(2, '0')}
                </span>
              )}
              {trackPosition && (
                <span className="text-[9px] font-black text-primary-600 uppercase tracking-tighter bg-primary-950 px-1 rounded border border-primary-800">
                  {trackPosition}
                </span>
              )}
            </div>
          )}
        </div>
        <p className="text-primary-500 text-xs font-medium truncate mt-0.5">{record.artist}</p>
        <div className="flex items-center gap-1.5 mt-2 overflow-hidden flex-wrap sm:flex-nowrap">
            {record.year > 0 && (
              <span className="text-[9px] font-black uppercase tracking-widest bg-primary-800 text-primary-400 px-2 py-0.5 rounded-lg flex-shrink-0 border border-primary-700">{record.year}</span>
            )}
            {record.genre && record.genre.length > 0 && (
              <span className="text-[9px] font-black uppercase tracking-widest bg-primary-900/20 text-primary-400 px-2 py-0.5 rounded-lg truncate max-w-[90px] flex-shrink-0 border border-primary-500/20">
                  {record.genre[0]}
              </span>
            )}
            {record.format && record.format.toLowerCase().includes('picture disc') ? (
              <span className="text-[9px] font-black uppercase tracking-widest bg-gradient-to-r from-purple-900/50 to-fuchsia-950/50 text-purple-300 border border-purple-500/50 px-2 py-0.5 rounded-lg flex items-center gap-1 flex-shrink-0 shadow-sm shadow-purple-950/40">
                <Disc3 className="w-2.5 h-2.5 text-purple-400 animate-[spin_6s_linear_infinite]" />
                Picture Disc
              </span>
            ) : (
              <span className="text-[9px] font-black uppercase tracking-widest border border-primary-800/80 bg-primary-950/40 text-primary-400 px-1.5 py-0.5 rounded-lg flex-shrink-0 truncate max-w-[110px]">
                {record.format}
              </span>
            )}
            {record.country && (
              <span className="text-[9px] font-black uppercase tracking-widest bg-purple-950/40 text-purple-300 border border-purple-500/30 px-1.5 py-0.5 rounded-lg flex-shrink-0 truncate max-w-[78px]">
                {record.country}
              </span>
            )}
        </div>
      </div>
    </div>
  );
};