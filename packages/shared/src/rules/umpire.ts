/**
 * Umpire scoring: replays point and undo events onto a score. The database has no CHECK
 * constraints for umpire events, so these rules are the only enforcement of "a side is set
 * for POINT and not for UNDO".
 */
import { checkMatchScore, gameWinner, type Game, type ScoringRules } from './scoring';

export type ScoreEvent = { id: string; kind: 'POINT' | 'UNDO'; side?: 'A' | 'B' };

export type RejectReason = 'pointNeedsSide' | 'undoHasSide' | 'matchFinished' | 'nothingToUndo';

export type ApplyResult = {
  games: Game[];
  serving: 'A' | 'B';
  finished: boolean;
  /** Why the events could not all be applied; the other fields hold the state before that event. */
  rejected?: RejectReason;
};

/**
 * Applies events in order to `current` (finished games, plus a game in progress as last entry).
 *
 * Replay contract: the caller replays the full stored event log from `[]` on every call. An
 * undo can only remove points present in `events`, so it cannot reach points already in
 * `current`; with no such point it is rejected as `nothingToUndo`. A decided match can still be
 * undone: nothing is final until the umpire sends it to the desk, and the server refuses every
 * event after that. The rally winner serves next; `initialServing` is the server before
 * the first point and defaults to 'A' only when omitted. `event.id` is not used for
 * deduplication; that is the caller's job. Processing stops at the first rejected event.
 */
export function applyEvents(
  current: Game[],
  events: ScoreEvent[],
  rules: ScoringRules,
  initialServing: 'A' | 'B' = 'A',
): ApplyResult {
  const games = current.map(([a, b]): Game => [a, b]);
  const scored: ('A' | 'B')[] = [];
  const isFinished = () => checkMatchScore(games, rules).ok;
  const state = (rejected?: RejectReason): ApplyResult => ({
    games: games.map(([a, b]): Game => [a, b]),
    serving: scored[scored.length - 1] ?? initialServing,
    finished: isFinished(),
    ...(rejected ? { rejected } : {}),
  });

  for (const event of events) {
    if (event.kind === 'POINT') {
      if (!event.side) return state('pointNeedsSide');
      if (isFinished()) return state('matchFinished');
      let game = games[games.length - 1];
      if (!game || gameWinner(game, rules)) {
        game = [0, 0];
        games.push(game);
      }
      game[event.side === 'A' ? 0 : 1] += 1;
      scored.push(event.side);
    } else {
      if (event.side) return state('undoHasSide');
      const side = scored.pop();
      const game = games[games.length - 1];
      if (!side || !game) return state('nothingToUndo');
      game[side === 'A' ? 0 : 1] -= 1;
      if (game[0] === 0 && game[1] === 0) games.pop();
    }
  }
  return state();
}

export type ScoreProgress = {
  bestOf: number;
  /** The last game is decided but the match is not: the next point starts the next game. */
  gameOver: boolean;
  /** The match is decided and can be sent to the desk. */
  matchOver: boolean;
};

/** What the umpire's screen needs to say about a replayed score besides the numbers. */
export function scoreProgress(result: ApplyResult, rules: ScoringRules): ScoreProgress {
  const last = result.games[result.games.length - 1];
  return {
    bestOf: rules.bestOf,
    gameOver: !result.finished && last !== undefined && gameWinner(last, rules) !== null,
    matchOver: result.finished,
  };
}
