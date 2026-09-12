import { ImageResponse } from 'next/og';

export const alt = 'Podium';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#0c1017',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 42 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-end',
            gap: 14,
            height: 144,
          }}
        >
          {[82, 128, 106].map((height, index) => (
            <div
              key={height}
              style={{
                width: 34,
                height,
                background: index === 1 ? '#559ef8' : '#3979d1',
                transform: 'skew(-10deg)',
              }}
            />
          ))}
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            height: 144,
            color: '#a9b3c5',
            fontFamily: 'Arial, sans-serif',
            fontSize: 112,
            fontWeight: 700,
            letterSpacing: -6,
          }}
        >
          podium
        </div>
      </div>
    </div>,
    size,
  );
}
