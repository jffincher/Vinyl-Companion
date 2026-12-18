
// Added React import to provide access to the React namespace for types like ReactNode
import React from "react";
import type { Metadata, Viewport } from "next";
import NetlifyBadgeMove from "../components/NetlifyBadgeMove";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vinyl Companion",
  description: "A mobile-first record collection manager visualizing Discogs stats and using Gemini AI.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Vinyl Companion",
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/pwa-192x192.png", sizes: "192x192", type: "image/png" },
      { url: "/pwa-512x512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#1e0836",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased selection:bg-primary-500 selection:text-white">
        {children}
        <NetlifyBadgeMove />
      </body>
    </html>
  );
}
