import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy — Vinyl Companion',
  description: 'Privacy Policy for the Vinyl Companion Android and web application.',
};

export default function PrivacyPolicyPage() {
  return (
    <main className="h-full overflow-y-auto bg-primary-950 text-primary-100 px-5 py-10">
      <div className="max-w-2xl mx-auto space-y-6 bg-primary-900/70 border border-primary-800 rounded-3xl p-6 sm:p-8 shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-primary-800 pb-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-widest text-purple-400">
              Legal &amp; Google Play Compliance
            </p>
            <h1 className="text-2xl font-black text-white tracking-tight mt-1">
              Vinyl Companion Privacy Policy
            </h1>
            <p className="text-xs text-primary-400 mt-1">
              Last updated: December 6, 2026 · Package ID: com.vinyllens.app
            </p>
          </div>
          <Link
            href="/"
            className="text-xs font-black uppercase tracking-widest px-3.5 py-2 rounded-xl bg-primary-800 hover:bg-primary-700 text-white border border-primary-700 transition-colors flex-shrink-0"
          >
            Back to App
          </Link>
        </div>

        <section className="space-y-2 text-sm text-primary-200 leading-relaxed">
          <h2 className="text-base font-black text-white">1. Overview</h2>
          <p>
            Vinyl Companion (&ldquo;we&rdquo;, &ldquo;our&rdquo;, or &ldquo;the app&rdquo;) is a vinyl record
            collection companion that lets collectors sync their public or token-authenticated Discogs
            library, inspect release statistics, scan marketplace valuations, generate sleeve
            collages, and curate playlists. We respect your privacy and collect no advertising or
            analytics profiles.
          </p>
        </section>

        <section className="space-y-2 text-sm text-primary-200 leading-relaxed">
          <h2 className="text-base font-black text-white">2. Data Stored on Your Device</h2>
          <p>
            Your Discogs username, optional Personal Access Token, cached record catalog, cached
            release pricing, and currency preferences are stored locally in your device&apos;s
            browser/WebView storage (<code className="text-purple-300">localStorage</code>). You can
            remove all stored credentials and cached records at any time from the{' '}
            <strong>Account / Settings</strong> tab by tapping <strong>Disconnect Account</strong>.
          </p>
        </section>

        <section className="space-y-2 text-sm text-primary-200 leading-relaxed">
          <h2 className="text-base font-black text-white">3. Third-Party Services &amp; Proxies</h2>
          <ul className="list-disc pl-5 space-y-1.5 text-primary-300">
            <li>
              <strong>Discogs API:</strong> When you sync your collection or request live pricing,
              Vinyl Companion sends your username (and optional token, if provided) through our secure
              server proxy solely to fetch data from <code className="text-purple-300">api.discogs.com</code>.
              Credentials are not persisted in a server database.
            </li>
            <li>
              <strong>Google Gemini API:</strong> When you request liner notes, artist news, or AI
              playlist curation, the selected artist/album metadata and collection summaries are
              processed via Google Gemini APIs to return your requested content.
            </li>
            <li>
              <strong>Album Artwork:</strong> Cover art images are fetched from Discogs image CDNs to
              display your shelves and render downloadable collages.
            </li>
          </ul>
        </section>

        <section className="space-y-2 text-sm text-primary-200 leading-relaxed">
          <h2 className="text-base font-black text-white">4. Data Sharing &amp; Children&apos;s Privacy</h2>
          <p>
            Vinyl Companion does not sell, rent, or share personal data with data brokers or advertisers,
            and contains no third-party ad SDKs. The app is not directed to children under 13.
          </p>
        </section>

        <section className="space-y-2 text-sm text-primary-200 leading-relaxed">
          <h2 className="text-base font-black text-white">5. Contact</h2>
          <p>
            If you have questions about this Privacy Policy or data deletion, contact{' '}
            <a
              href="mailto:Jffincher@gmail.com"
              className="text-purple-400 hover:text-purple-300 underline underline-offset-4"
            >
              Jffincher@gmail.com
            </a>
            .
          </p>
        </section>
      </div>
    </main>
  );
}
