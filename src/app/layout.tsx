import type { Metadata, Viewport } from 'next';
import './globals.css';
import { SwRegister } from '@/components/SwRegister';
import { ACTIVE_THEME, themeCss, themeInitScript } from '@/theme';
import { ThemeClock } from '@/theme/ThemeClock';
import { Haptics } from '@/components/Haptics';

// Betűtípus: Figtree (SIL Open Font License – public/fonts/figtree/OFL.txt), Dani 2026-12-21 („E – Figtree”); a @font-face a globals.css elején

export const metadata: Metadata = {
  title: 'Arctavia Desk',
  description: 'Arctavia belső levelező- és projektkezelő',
  applicationName: 'Arctavia Desk',
  appleWebApp: { capable: true, title: 'Arctavia Desk', statusBarStyle: 'default' },
  icons: { icon: [{ url: '/icons/favicon-32.png', sizes: '32x32', type: 'image/png' }, { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }], apple: '/icons/apple-touch-icon.png' },
  robots: { index: false, follow: false },
};

// a felső sáv színét a napszak szerint a fejben futó szkript és a ThemeClock állítja át
export const viewport: Viewport = {
  width: 'device-width', initialScale: 1, viewportFit: 'cover',
  themeColor: ACTIVE_THEME.periods.del.vars.bg,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // suppressHydrationWarning: a <html> data-period / data-scheme attribútumát a megjelenés előtt a szkript állítja be
  return (
    <html lang="hu" data-theme={ACTIVE_THEME.id} suppressHydrationWarning>
      <head>
        <style id="theme-vars" dangerouslySetInnerHTML={{ __html: themeCss() }} />
        <script id="theme-init" dangerouslySetInnerHTML={{ __html: themeInitScript() }} />
        <link rel="preload" href="/fonts/figtree/figtree-latin-400-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/figtree/figtree-latin-700-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body>
        {children}
        <ThemeClock />
        <Haptics />
        <SwRegister />
      </body>
    </html>
  );
}
