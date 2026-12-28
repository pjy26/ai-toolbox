import type { Metadata, Viewport } from "next";
import { Inter, Newsreader } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/components/auth-provider";
import { MembershipProvider } from "@/components/membership-provider";
import { LocaleProvider } from "@/components/locale-provider";
import { PwaRegister } from "@/components/pwa-register";

const inter = Inter({
  subsets: ["latin"],
  preload: false,
  variable: "--font-inter",
  display: "swap",
});

const newsreader = Newsreader({
  subsets: ["latin"],
  preload: false,
  style: ["normal", "italic"],
  variable: "--font-newsreader",
  display: "swap",
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://www.amarapjy.xyz";
const title = "Amara · An AI companion you can talk to anytime";
const description = "One day, this moment will be a memory you’ll hold dear. Share your day with Amara as she learns what you like and grows with you.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title,
  applicationName: "Amara",
  description,
  openGraph: {
    type: "website",
    siteName: "Amara",
    title,
    description,
    locale: "en_US",
    alternateLocale: ["zh_CN"],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
  },
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title,
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/icons/favicon.svg", type: "image/svg+xml" },
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/favicon-16.png", sizes: "16x16", type: "image/png" },
      { url: "/icons/favicon-48.png", sizes: "48x48", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: [{ url: "/icons/favicon.ico" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  other: {
    "mobile-web-app-capable": "yes",
    "google": "notranslate",
    "waffo-verify": "e380c83311d7ed59ed0b12f763e69006",
  },
};

export const viewport: Viewport = {
  themeColor: "#F8F5EF",
  colorScheme: "light",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" translate="no" className="notranslate" suppressHydrationWarning>
      <body
        suppressHydrationWarning
        className={`${inter.variable} ${newsreader.variable} notranslate min-h-screen antialiased`}
      >
        <div id="amara-root">
          <AuthProvider>
            <MembershipProvider>
              <LocaleProvider>{children}</LocaleProvider>
            </MembershipProvider>
          </AuthProvider>
          <PwaRegister />
        </div>
      </body>
    </html>
  );
}
