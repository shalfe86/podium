import { getAppIconSet } from '@/lib/config/app-icon';

export function GET() {
  const icons = getAppIconSet();
  const manifest = {
    id: '/',
    name: 'Podium Fantasy Football',
    short_name: 'Podium',
    description: 'Fresh lineups. Lasting rivalries.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#07080c',
    theme_color: '#07080c',
    icons: [
      {
        src: icons.icon192,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: icons.icon512,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: icons.icon512Maskable,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };

  return new Response(JSON.stringify(manifest), {
    headers: {
      'content-type': 'application/manifest+json; charset=utf-8',
      'cache-control': 'no-cache, max-age=0, must-revalidate',
    },
  });
}
