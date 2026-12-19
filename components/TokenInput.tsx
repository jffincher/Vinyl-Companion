'use client';

import React, { useState, useRef, useEffect } from 'react';
import { ClipboardPaste, Eye, EyeOff, Check } from 'lucide-react';
import { triggerHaptic } from '../services/haptics';
import { isAppleTouchDevice } from '../lib/safeStorage';

interface TokenInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  variant?: 'purple' | 'amber';
  size?: 'md' | 'sm';
  autoFocus?: boolean;
  ariaLabel?: string;
}

export const TokenInput: React.FC<TokenInputProps> = ({
  id,
  value,
  onChange,
  placeholder = 'Paste Discogs user token...',
  variant = 'purple',
  size = 'md',
  autoFocus = false,
  ariaLabel = 'Discogs Personal Access Token',
}) => {
  const [showToken, setShowToken] = useState(false);
  const [supportsTextSecurity, setSupportsTextSecurity] = useState(false);
  const [pasteStatus, setPasteStatus] = useState<'idle' | 'pasted' | 'empty' | 'blocked'>('idle');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      setSupportsTextSecurity(
        typeof CSS !== 'undefined' &&
          typeof CSS.supports === 'function' &&
          CSS.supports('-webkit-text-security', 'disc')
      );
    } catch {
      setSupportsTextSecurity(false);
    }
  }, []);

  useEffect(() => {
    if (autoFocus && !isAppleTouchDevice()) {
      inputRef.current?.focus();
    }
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, [autoFocus]);

  const setTransientStatus = (status: 'pasted' | 'empty' | 'blocked', ms: number) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    setPasteStatus(status);
    timerRef.current = window.setTimeout(() => {
      setPasteStatus('idle');
      timerRef.current = null;
    }, ms);
  };

  const handlePasteClick = async () => {
    triggerHaptic('light');
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
        inputRef.current?.focus();
        setTransientStatus('blocked', 4500);
        return;
      }
      const raw = await navigator.clipboard.readText();
      const clean = (raw || '').trim().replace(/[^\x21-\x7E]/g, '');
      if (!clean) {
        setTransientStatus('empty', 2800);
        return;
      }
      onChange(clean);
      setTransientStatus('pasted', 2200);
    } catch {
      inputRef.current?.focus();
      setTransientStatus('blocked', 4500);
    }
  };

  const focusRing =
    variant === 'amber'
      ? 'focus-within:border-amber-400 focus-within:ring-amber-500/30'
      : 'focus-within:border-purple-400 focus-within:ring-primary-500/30';

  const pasteBtnColor =
    variant === 'amber'
      ? 'text-amber-300 hover:text-amber-200 hover:bg-amber-500/15'
      : 'text-purple-300 hover:text-purple-200 hover:bg-purple-500/15';

  const heightClass = size === 'sm' ? 'min-h-[42px]' : 'min-h-[46px]';
  const inputPadY = size === 'sm' ? 'py-2' : 'py-3';

  return (
    <div className="space-y-1.5 w-full min-w-0">
      <div
        className={`flex items-center w-full bg-primary-950 border border-primary-700 rounded-xl transition-all focus-within:ring-2 overflow-hidden ${focusRing} ${heightClass}`}
      >
        <input
          ref={inputRef}
          id={id}
          name="discogs-api-token"
          type={showToken || supportsTextSecurity ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={ariaLabel}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="off"
          data-1p-ignore="true"
          data-lpignore="true"
          data-form-type="other"
          inputMode="text"
          enterKeyHint="done"
          className={`flex-1 min-w-0 bg-transparent px-3.5 ${inputPadY} text-primary-100 placeholder-primary-600 focus:outline-none font-mono text-xs ${
            !showToken && supportsTextSecurity ? 'mask-secret' : ''
          }`}
        />
        <div className="flex items-center gap-0.5 pr-1.5 flex-shrink-0 border-l border-primary-800/80 pl-1">
          <button
            type="button"
            onClick={handlePasteClick}
            title="Paste token from clipboard"
            aria-label="Paste token from clipboard"
            className={`flex items-center gap-1 px-2 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors active:scale-95 min-h-[36px] ${
              pasteStatus === 'pasted' ? 'text-green-400 bg-green-500/15' : pasteBtnColor
            }`}
          >
            {pasteStatus === 'pasted' ? (
              <>
                <Check className="w-3.5 h-3.5 flex-shrink-0" />
                <span className="hidden sm:inline">Pasted</span>
              </>
            ) : (
              <>
                <ClipboardPaste className="w-3.5 h-3.5 flex-shrink-0" />
                <span>Paste</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              setShowToken((prev) => !prev);
            }}
            title={showToken ? 'Hide token' : 'Show token'}
            aria-label={showToken ? 'Hide token' : 'Show token'}
            className="flex items-center justify-center p-2 rounded-lg text-primary-400 hover:text-primary-200 hover:bg-primary-800/60 transition-colors active:scale-95 min-w-[36px] min-h-[36px]"
          >
            {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {pasteStatus === 'empty' && (
        <p className="text-[10px] text-amber-300 font-semibold ml-1">
          Clipboard is empty — copy your token on Discogs first, then tap Paste.
        </p>
      )}
      {pasteStatus === 'blocked' && (
        <p className="text-[10px] text-amber-300 font-semibold ml-1">
          Browser blocked clipboard access. Tap &amp; hold inside the box and choose Paste (or pinch out with 3 fingers on iPad).
        </p>
      )}
    </div>
  );
};
