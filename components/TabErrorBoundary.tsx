'use client';

import React from 'react';
import { RefreshCw, Disc3 } from 'lucide-react';

interface TabErrorBoundaryProps {
  tabName: string;
  tabKey: string;
  children: React.ReactNode;
}

interface TabErrorBoundaryState {
  hasError: boolean;
  message: string;
  isChunkError: boolean;
}

export class TabErrorBoundary extends React.Component<
  TabErrorBoundaryProps,
  TabErrorBoundaryState
> {
  constructor(props: TabErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '', isChunkError: false };
  }

  static getDerivedStateFromError(error: unknown): TabErrorBoundaryState {
    const rawMsg =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
        ? error
        : 'Unexpected display error';
    const isChunkError =
      /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module/i.test(rawMsg);
    return {
      hasError: true,
      message: rawMsg.slice(0, 180),
      isChunkError,
    };
  }

  componentDidCatch(error: unknown) {
    console.error(`Error in ${this.props.tabName} tab:`, error);
  }

  componentDidUpdate(prevProps: TabErrorBoundaryProps) {
    if (prevProps.tabKey !== this.props.tabKey && this.state.hasError) {
      this.setState({ hasError: false, message: '', isChunkError: false });
    }
  }

  handleRetry = () => {
    if (this.state.isChunkError && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, message: '', isChunkError: false });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 flex items-center justify-center min-h-[50vh]">
          <div className="w-full max-w-sm bg-primary-900 border border-primary-800 rounded-3xl p-6 text-center space-y-4 shadow-xl">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-primary-950 border border-primary-700 flex items-center justify-center">
              <Disc3 className="w-6 h-6 text-primary-400" />
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-black text-white">
                {this.state.isChunkError
                  ? `${this.props.tabName} needs a quick refresh`
                  : `Could not open ${this.props.tabName}`}
              </h3>
              <p className="text-xs text-primary-300 leading-relaxed">
                {this.state.isChunkError
                  ? 'A newer version of the app was loaded. Tap below to refresh without losing your saved collection.'
                  : 'This tab hit an unexpected issue while rendering on this device.'}
              </p>
              {!this.state.isChunkError && this.state.message && (
                <p className="text-[10px] font-mono text-primary-400 bg-primary-950/80 border border-primary-800 rounded-xl px-3 py-2 break-words">
                  {this.state.message}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={this.handleRetry}
              className="w-full min-h-[44px] bg-primary-600 hover:bg-primary-500 text-white rounded-xl px-4 py-2.5 text-xs font-black uppercase tracking-widest flex items-center justify-center gap-2 transition-all active:scale-95"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{this.state.isChunkError ? 'Refresh App' : 'Try Again'}</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
