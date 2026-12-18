'use client';

import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches) ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    const isIPadOS =
      userAgent.includes('macintosh') && navigator.maxTouchPoints > 1;
    setIsIOS(/iphone|ipad|ipod/.test(userAgent) || isIPadOS);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    install,
  };
}

export const PWAInstallButton: React.FC<{ variant?: 'header' | 'card' }> = ({
  variant = 'header',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    if (variant === 'card') {
      return (
        <button
          type="button"
          onClick={install}
          className="w-full flex justify-between items-center bg-purple-950/40 border border-purple-500/40 p-4 rounded-xl hover:bg-purple-900/40 transition-all group"
        >
          <div className="flex items-center gap-2.5">
            <Smartphone className="h-4 w-4 text-purple-400" />
            <span className="text-xs font-black uppercase tracking-widest text-purple-200">
              Install Vinyl Companion App
            </span>
          </div>
          <Download className="h-4 w-4 text-purple-400" />
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={install}
        className="flex items-center gap-1.5 bg-purple-600 hover:bg-purple-500 text-white px-2.5 py-1.5 rounded-xl transition-all shadow-sm active:scale-95"
        title="Install Vinyl Companion on your device"
      >
        <Download className="h-3.5 w-3.5" />
        <span className="text-[10px] font-black uppercase tracking-widest">Install</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            variant === 'card'
              ? 'w-full flex justify-between items-center bg-primary-950 border border-primary-800 p-4 rounded-xl hover:border-purple-500/50 transition-all'
              : 'flex items-center gap-1 bg-primary-900 hover:bg-primary-800 border border-primary-700 text-primary-200 px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest'
          }
        >
          <span className="flex items-center gap-2">
            <Smartphone className="h-3.5 w-3.5 text-purple-400" />
            {variant === 'card' ? 'Install on iPhone / iPad' : 'Install'}
          </span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-3xl bg-primary-900 border border-purple-500/40 p-6 shadow-2xl space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-black text-white">Install on iPhone / iPad</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="text-primary-400 hover:text-white min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-xl"
                  aria-label="Close install instructions"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="text-xs text-primary-200 leading-relaxed">
                1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar (bottom on iPhone, top-right on iPad Mini).
                <br />
                2. Scroll down and tap <strong>Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[44px] rounded-xl bg-purple-600 hover:bg-purple-500 py-2.5 text-xs font-black uppercase tracking-widest text-white"
              >
                Got It
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(true);

  useEffect(() => {
    setIsOnline(navigator.onLine);
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed top-[max(0.75rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-xl bg-amber-600/95 px-3 py-1.5 text-[10px] font-black uppercase tracking-widest text-white shadow-xl border border-amber-400/50 whitespace-nowrap">
      <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
      Offline Mode — Using Saved Library
    </div>
  );
};
