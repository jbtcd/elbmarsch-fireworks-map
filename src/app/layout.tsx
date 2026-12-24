import type { Metadata, Viewport } from "next";
import type { JSX, ReactNode } from "react";
import { GERMAN_UI_COPY } from "@/config/zones.config";
import "./globals.css";

export const metadata: Metadata = {
  title: GERMAN_UI_COPY.siteTitle,
  description: GERMAN_UI_COPY.metaDescription,
  openGraph: {
    title: GERMAN_UI_COPY.siteTitle,
    description: GERMAN_UI_COPY.metaDescription,
    type: "website",
    locale: "de_DE",
    siteName: GERMAN_UI_COPY.siteTitle,
  },
  twitter: {
    card: "summary_large_image",
    title: GERMAN_UI_COPY.siteTitle,
    description: GERMAN_UI_COPY.metaDescription,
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
