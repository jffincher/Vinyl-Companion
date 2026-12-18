import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Vinyl Companion',
    short_name: 'Vinyl Comp',
    description:
      'A responsive vinyl record collection manager for iPhone, iPad, and web that visualizes Discogs stats, scans barcodes and live marketplace values, and curates AI playlists and sleeve collages.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#1e0836',
    theme_color: '#1e0836',
    categories: ['music', 'entertainment', 'utilities'],
    icons: [
      {
        src: '/pwa-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
