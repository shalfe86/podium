import type { Metadata, Viewport } from 'next';
import {
  Barlow_Condensed,
  JetBrains_Mono,
  Plus_Jakarta_Sans,
} from 'next/font/google';
import { MotionProvider } from '@/components/motion/motion-provider';
import { PodiumLaunchIntro } from '@/components/intro/podium-launch-intro';
import { getAppIconSet } from '@/lib/config/app-icon';
import './globals.css';

const fontDisplay = Barlow_Condensed({
  subsets: ['latin'],
  weight: ['700', '800'],
  style: ['normal', 'italic'],
  variable: '--font-display',
  display: 'swap',
});

const fontSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const fontMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['700'],
  variable: '--font-mono',
  display: 'swap',
});

export const viewport: Viewport = {
  themeColor: '#07080c',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

const siteOrigin =
  process.env.NEXT_PUBLIC_SITE_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : 'http://localhost:3000');

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin),
  title: 'Podium — Sunday belongs to your league',
  description:
    'Your Sunday fantasy football command center. Build a lineup. Chase the lead. Own the season.',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Podium',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const appIcons = getAppIconSet();
  return (
    <html
      lang="en"
      className={`dark ${fontDisplay.variable} ${fontSans.variable} ${fontMono.variable}`}
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{if(!sessionStorage.getItem('podium:launch-intro:v1')){document.documentElement.dataset.podiumIntro='pending';}}catch(e){}`,
          }}
        />
        <link
          rel="manifest"
          href="/manifest.webmanifest"
          crossOrigin="use-credentials"
        />
        <link
          rel="apple-touch-icon"
          sizes="180x180"
          href={appIcons.appleTouch}
        />
        <link
          rel="icon"
          href={appIcons.favicon32}
          type="image/png"
          sizes="32x32"
        />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="icon" href="/favicon.ico" sizes="any" />
      </head>
      <body>
        <MotionProvider>
          <PodiumLaunchIntro />
          {children}
        </MotionProvider>
      </body>
    </html>
  );
}
