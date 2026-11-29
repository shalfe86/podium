import 'server-only';
import type { GameCenterIdentity } from '../contracts/game-center';

export interface GameCenterSourcePayload {
  summary: unknown;
  status?: unknown;
  situation?: unknown;
  lastPlay?: unknown;
  observedAt: string;
}

export type GameCenterSource = (
  identity: GameCenterIdentity,
) => Promise<GameCenterSourcePayload>;

type SourceOptions = {
  request?: typeof fetch;
  now?: () => Date;
};

const CORE_ORIGIN = 'https://sports.core.api.espn.com';
const CORE_PATH = '/v2/sports/football/leagues/nfl/events';
const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;

function reference(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const ref = (value as Record<string, unknown>).$ref;
  return typeof ref === 'string' ? ref : null;
}

/** References select a verified same-event play ID; their host/query are never fetched. */
export function sameEventPlayUrl(
  externalId: string,
  value: unknown,
): string | null {
  if (!/^\d{1,20}$/.test(externalId)) return null;
  const ref = reference(value);
  if (!ref) return null;
  try {
    const url = new URL(ref);
    const prefix = `${CORE_PATH}/${externalId}/competitions/${externalId}/plays/`;
    const playId = url.pathname.startsWith(prefix)
      ? url.pathname.slice(prefix.length)
      : '';
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.hostname !== 'sports.core.api.espn.com' ||
      url.port ||
      url.username ||
      url.password ||
      url.hash ||
      !/^\d{1,30}$/.test(playId)
    )
      return null;
    return `${CORE_ORIGIN}${prefix}${playId}?lang=en&region=us`;
  } catch {
    return null;
  }
}

async function readJson(request: typeof fetch, url: string) {
  const response = await request(url, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error('Game feed unavailable');
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > MAX_PAYLOAD_BYTES)
    throw new Error('Game feed unavailable');
  const payload = await response.text();
  if (Buffer.byteLength(payload, 'utf8') > MAX_PAYLOAD_BYTES)
    throw new Error('Game feed unavailable');
  return JSON.parse(payload) as unknown;
}

/** Isolated public-feed reads. No scoring, archive, or other database writes. */
export async function readEspnGameCenterSource(
  identity: GameCenterIdentity,
  options: SourceOptions = {},
): Promise<GameCenterSourcePayload> {
  const eventId = identity.externalId;
  if (!/^\d{1,20}$/.test(eventId)) throw new Error('Game feed unavailable');
  const request = options.request ?? fetch;
  const eventPath = `${CORE_ORIGIN}${CORE_PATH}/${eventId}/competitions/${eventId}`;
  const [summaryResult, statusResult, situationResult] =
    await Promise.allSettled([
      readJson(
        request,
        `https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${eventId}&enable=plays,boxscore`,
      ),
      readJson(request, `${eventPath}/status?lang=en&region=us`),
      readJson(request, `${eventPath}/situation?lang=en&region=us`),
    ]);
  if (summaryResult.status !== 'fulfilled')
    throw new Error('Game feed unavailable');
  const status =
    statusResult.status === 'fulfilled' ? statusResult.value : undefined;
  const situation =
    situationResult.status === 'fulfilled' ? situationResult.value : undefined;
  const playUrl = sameEventPlayUrl(
    eventId,
    situation && typeof situation === 'object'
      ? (situation as Record<string, unknown>).lastPlay
      : null,
  );
  let lastPlay: unknown;
  if (playUrl) {
    try {
      lastPlay = await readJson(request, playUrl);
    } catch {
      // A missing play cannot establish possession or ball position.
    }
  }
  return {
    summary: summaryResult.value,
    status,
    situation,
    lastPlay,
    observedAt: (options.now ?? (() => new Date()))().toISOString(),
  };
}
