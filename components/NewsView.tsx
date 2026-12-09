'use client';

import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { Newspaper, Sparkles, RefreshCw, Music } from 'lucide-react';
import { generateArtistNews } from '../services/geminiService';
import { RecordItem } from '../types';

interface NewsViewProps {
  collection: RecordItem[];
}

export const NewsView: React.FC<NewsViewProps> = ({ collection }) => {
  const [news, setNews] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchNews = async () => {
    if (collection.length === 0) return;
    
    setIsLoading(true);
    setError(null);
    
    try {
      // Get a random selection of artists to keep the prompt size manageable
      const allArtists = Array.from(new Set(collection.map(r => r.artist)));
      const shuffled = [...allArtists].sort(() => 0.5 - Math.random());
      const selectedArtists = shuffled.slice(0, 15);
      
      const newsItems = await generateArtistNews(selectedArtists);
      setNews(newsItems);
    } catch (err) {
      setError("Failed to fetch artist news.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchNews();
  }, []);

  return (
    <div className="flex flex-col h-full overflow-hidden bg-gray-950">
      <div className="p-6 border-b border-white/10 flex justify-between items-center">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <Newspaper className="text-sky-400" />
            Artist News
          </h2>
          <p className="text-gray-400 text-sm mt-1">
            Curated insights about artists in your collection
          </p>
        </div>
        <button 
          onClick={fetchNews}
          disabled={isLoading}
          className="p-2 rounded-full bg-white/5 hover:bg-white/10 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-5 h-5 ${isLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-6 custom-scrollbar">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center h-64 gap-4">
            <div className="relative">
              <Sparkles className="w-12 h-12 text-sky-400 animate-pulse" />
              <div className="absolute inset-0 blur-xl bg-sky-500/20 animate-pulse" />
            </div>
            <p className="text-gray-400 animate-pulse">Consulting the music archives...</p>
          </div>
        ) : error ? (
          <div className="text-center p-8 bg-red-500/10 rounded-2xl border border-red-500/20">
            <p className="text-red-400">{error}</p>
            <button 
              onClick={fetchNews}
              className="mt-4 px-4 py-2 bg-red-500/20 hover:bg-red-500/30 rounded-lg transition-colors text-sm"
            >
              Try Again
            </button>
          </div>
        ) : news.length > 0 ? (
          <div className="space-y-6">
            {news.map((item, index) => (
              <motion.div
                key={index}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.1 }}
                className="p-5 bg-white/5 rounded-2xl border border-white/10 hover:border-sky-500/30 transition-all group"
              >
                <div className="flex gap-4">
                  <div className="mt-1">
                    <div className="w-8 h-8 rounded-full bg-sky-500/10 flex items-center justify-center">
                      <Music className="w-4 h-4 text-sky-400" />
                    </div>
                  </div>
                  <p className="text-gray-200 leading-relaxed">
                    {item}
                  </p>
                </div>
              </motion.div>
            ))}
          </div>
        ) : (
          <div className="text-center p-12">
            <Music className="w-16 h-16 text-gray-700 mx-auto mb-4" />
            <p className="text-gray-500">No collection data found. Sync your Discogs library to get personalized news.</p>
          </div>
        )}
      </div>
    </div>
  );
};
