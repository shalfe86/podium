import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = {
  title: 'Podium — Sunday belongs to your league',
  description:
    'Your Sunday fantasy football command center. Build a lineup. Chase the lead. Own the season.',
  manifest: '/manifest.webmanifest',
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
      <body>{children}</body>
    </html>
  );
}
