import type { GameFieldPosition } from '../../contracts/game-center';

/** The field is schematic: home goal line is always left, away goal line right. */
export function fieldPositionPercent(
  position: GameFieldPosition | null,
): number | null {
  const yards = position?.yardsFromHomeGoalLine;
  return typeof yards === 'number' &&
    Number.isFinite(yards) &&
    yards >= 0 &&
    yards <= 100
    ? yards
    : null;
}

/** Convert an explicitly identified territory; never parse provider prose in React. */
export function relativeFieldPosition(
  territory: 'own' | 'opponent' | 'midfield',
  yards: number,
  possession: 'home' | 'away',
): GameFieldPosition | null {
  if (territory === 'midfield')
    return yards === 50 ? { yardsFromHomeGoalLine: 50 } : null;
  if (!Number.isFinite(yards) || yards < 0 || yards > 50) return null;
  const fromOwn = territory === 'own' ? yards : 100 - yards;
  return {
    yardsFromHomeGoalLine: possession === 'home' ? fromOwn : 100 - fromOwn,
  };
}

export function fieldPositionLabel(
  position: GameFieldPosition | null,
  home: string,
  away: string,
): string | null {
  const yards = fieldPositionPercent(position);
  if (yards === null) return null;
  if (yards === 50) return 'Midfield';
  if (yards === 0) return `${home} goal line`;
  if (yards === 100) return `${away} goal line`;
  return yards < 50 ? `${home} ${yards}` : `${away} ${100 - yards}`;
}

export function downDistanceLabel(
  down: number | null,
  distance: number | null,
  goalToGo: boolean | null,
): string | null {
  if (down === null || !Number.isInteger(down) || down < 1 || down > 4)
    return null;
  const ordinal = ['1st', '2nd', '3rd', '4th'][down - 1];
  if (goalToGo === true) return `${ordinal} & Goal`;
  return distance !== null && Number.isFinite(distance) && distance >= 0
    ? `${ordinal} & ${distance}`
    : null;
}
