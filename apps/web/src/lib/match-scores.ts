type Row = {
  status: string;
  sets: { scoreA: number; scoreB: number }[];
  /** The umpire's running score, game by game, for matches still being scored. */
  games: readonly (readonly [number, number])[] | null;
};

/**
 * The scores to print for each side of a match card. A match being scored (or waiting for the
 * desk) shows the umpire's running score; every other match shows only the desk's confirmed sets.
 */
export function matchScores(item: Row): { a: number[]; b: number[] } {
  const scoring = item.status === 'IN_PROGRESS' || item.status === 'AWAITING_DESK';
  if (scoring && item.games && item.games.length > 0) {
    return { a: item.games.map((g) => g[0]), b: item.games.map((g) => g[1]) };
  }
  return { a: item.sets.map((s) => s.scoreA), b: item.sets.map((s) => s.scoreB) };
}
