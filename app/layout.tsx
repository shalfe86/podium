import type { Metadata, Viewport } from 'next';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-800.css';
import '@fontsource/barlow-condensed/latin-700-italic.css';
import '@fontsource/barlow-condensed/latin-800-italic.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import '@fontsource/plus-jakarta-sans/latin-400.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import { MotionProvider } from '@/components/motion/motion-provider';
import { PodiumLaunchIntro } from '@/components/intro/podium-launch-intro';
import { getAppIconSet } from '@/lib/config/app-icon';
import './globals.css';

export const viewport: Viewport = {
  themeColor: '#07080c',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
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
      className="dark"
      style={{ touchAction: 'pan-x pan-y' }}
    >
      <head>
        {process.env.VERCEL_ENV === 'production' && (
          <style>{'vercel-live-feedback { display: none !important; }'}</style>
        )}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (() => {
                const options = { capture: true, passive: false };
                const preventPinch = event => {
                  if (event.cancelable && (!event.touches || event.touches.length > 1)) {
                    event.preventDefault();
                  }
                };
                for (const type of ['gesturestart', 'gesturechange', 'touchstart', 'touchmove']) {
                  document.addEventListener(type, preventPinch, options);
                }
              })();
              try{if(!sessionStorage.getItem('podium:launch-intro:v1')){document.documentElement.dataset.podiumIntro='pending';}}catch(e){}`,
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
