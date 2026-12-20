import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import { SwRegister } from '@/components/SwRegister';
import { ACTIVE_THEME, themeCss, themeInitScript } from '@/theme';
import { ThemeClock } from '@/theme/ThemeClock';

// Inter (SIL Open Font License – src/theme/fonts/OFL.txt); Apple-eszközön a rendszerbetű az első, mint a mintában
const inter = localFont({
  src: [{ path: '../theme/fonts/Inter_400Regular.ttf', weight: '400', style: 'normal' }, { path: '../theme/fonts/Inter_700Bold.ttf', weight: '700', style: 'normal' }],
  variable: '--font-inter', display: 'swap', fallback: ['system-ui', 'sans-serif'],
});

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
    <html lang="hu" data-theme={ACTIVE_THEME.id} className={inter.variable} suppressHydrationWarning>
      <head>
        <style id="theme-vars" dangerouslySetInnerHTML={{ __html: themeCss() }} />
        <script id="theme-init" dangerouslySetInnerHTML={{ __html: themeInitScript() }} />
      </head>
      <body>
        {children}
        <ThemeClock />
        <SwRegister />
      </body>
    </html>
  );
}
