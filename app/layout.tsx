import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = {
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
  return (
    <html lang="en" className="dark">
      <head>
        <link
          rel="manifest"
          href="/manifest.webmanifest"
          crossOrigin="use-credentials"
        />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="icon" href="/favicon.ico" sizes="any" />
      </head>
      <body>{children}</body>
    </html>
  );
}
