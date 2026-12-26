import type { Metadata, Viewport } from "next";
import type { JSX, ReactNode } from "react";
import {
  formatCoverageHeadline,
  formatStateList,
  isAllGermanyActive,
} from "@/config/rules.config";
import { SITE_CONFIG } from "@/config/site.config";
import { withBasePath } from "@/lib/base-path";
import "./globals.css";

const COVERAGE_HEADLINE = formatCoverageHeadline();
const COVERAGE_PROSE = isAllGermanyActive()
  ? "ganz Deutschland (alle 16 Bundesländer)"
  : formatStateList("full");

const PAGE_TITLE = `Feuerwerksverbotszonen – ${COVERAGE_HEADLINE}`;
const PAGE_DESCRIPTION = `Interaktive Orientierungskarte der Feuerwerksverbotszonen (Kategorie F2) für ${COVERAGE_PROSE}. Privates Projekt auf Basis von OpenStreetMap.`;
const SOCIAL_DESCRIPTION = `Wo ist Feuerwerk (Kat. F2) in ${COVERAGE_HEADLINE} verboten? Unverbindliche Orientierungskarte mit Abständen & Gründen.`;

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  applicationName: PAGE_TITLE,
  alternates: {
    canonical: `${SITE_CONFIG.siteUrl}/`,
  },
  robots: {
    index: true,
    follow: true,
  },
  icons: {
    icon: [
      { url: withBasePath("/favicon.ico"), sizes: "any" },
      {
        url: withBasePath("/favicon-32x32.png"),
        sizes: "32x32",
        type: "image/png",
      },
      {
        url: withBasePath("/icon-192.png"),
        sizes: "192x192",
        type: "image/png",
      },
    ],
    shortcut: [withBasePath("/favicon.ico")],
    apple: [
      {
        url: withBasePath("/apple-touch-icon.png"),
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
  manifest: withBasePath("/manifest.webmanifest"),
  openGraph: {
    type: "website",
    locale: "de_DE",
    siteName: PAGE_TITLE,
    title: PAGE_TITLE,
    description: SOCIAL_DESCRIPTION,
    url: `${SITE_CONFIG.siteUrl}/`,
    images: [
      {
        url: `${SITE_CONFIG.siteUrl}/og-image.jpg`,
        width: 1200,
        height: 630,
        type: "image/jpeg",
        alt: "Feuerwerksverbotszonen – Orientierungskarte (Kat. F2 · Abstände · Gründe)",
      },
      {
        url: `${SITE_CONFIG.siteUrl}/og-square.jpg`,
        width: 1080,
        height: 1080,
        type: "image/jpeg",
        alt: "Feuerwerksverbotszonen – Orientierungskarte (Kat. F2 · Abstände · Gründe)",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: PAGE_TITLE,
    description: SOCIAL_DESCRIPTION,
    images: [`${SITE_CONFIG.siteUrl}/og-image.jpg`],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: "#0f172a",
};

export interface RootLayoutProps {
  readonly children: ReactNode;
}

export default function RootLayout({ children }: RootLayoutProps): JSX.Element {
  return (
    <html lang="de">
      <body className="antialiased">{children}</body>
    </html>
  );
}
