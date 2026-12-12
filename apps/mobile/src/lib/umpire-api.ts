import { ApiError, apiGet, apiPost, apiSend } from '@/lib/api';
import { getDeviceId } from '@/lib/device';

/**
 * Every umpire request sends this phone's id too. The server checks it is the same phone that
 * signed in, so a request without it is refused and the umpire is sent back to sign in.
 */
async function device(): Promise<Record<string, string>> {
  return { 'X-Device-Id': await getDeviceId() };
}

/** GET an umpire route (path starts with /umpire). */
export async function umpireGet<T>(path: string, token: string): Promise<T> {
  return apiGet<T>(path, undefined, token, await device());
}

/** POST to an umpire route (path starts with /umpire). */
export async function umpirePost<T>(path: string, body: unknown, token: string): Promise<T> {
  return apiPost<T>(path, body, token, await device());
}

const umpireDelete = async <T>(path: string, token: string): Promise<T> =>
  (await apiSend<T>('DELETE', path, undefined, token, await device())) as T;

export type CourtItem = {
  id: string;
  number: number;
  name: string | null;
  status: 'FREE' | 'HELD' | 'HELD_BY_ME';
  holderName: string | null;
  /** The court's current match; a side's name is null when its players aren't known. */
  match: {
    id: string;
    status: string;
    round: number;
    matchNumber: number;
    sideA?: string | null;
    sideB?: string | null;
  } | null;
};

export type TakeoverCreated = { id: string; courtId: string; status: string; expiresAt: string };

const base = '/umpire';

/** Player names by match, as last seen on the court list, for the screens that follow it. */
const sides = new Map<string, { A?: string | null; B?: string | null }>();

export const sideNames = (matchId: string) => sides.get(matchId) ?? {};

export const fetchCourts = (token: string) =>
  umpireGet<{ courts: CourtItem[] }>(`${base}/courts`, token).then((r) => {
    for (const { match } of r.courts)
      if (match) sides.set(match.id, { A: match.sideA, B: match.sideB });
    return r.courts;
  });

export const claimCourt = (token: string, courtId: string) =>
  umpirePost<{ ok: true }>(`${base}/courts/${courtId}/claim`, {}, token);

export const releaseCourt = (token: string, courtId: string) =>
  umpireDelete<{ ok: true }>(`${base}/courts/${courtId}/claim`, token);

export const startMatch = (token: string, matchId: string, serving: 'A' | 'B') =>
  umpirePost<{ ok: true }>(`${base}/matches/${matchId}/start`, { serving }, token);

export const finishMatch = (token: string, matchId: string) =>
  umpirePost<{ status: string; games: [number, number][] }>(
    `${base}/matches/${matchId}/finish`,
    {},
    token,
  );

/**
 * Sends a walkover, retirement or (with the reason) a disqualification to the desk, naming the
 * side that wins.
 */
export const endMatchEarly = (
  token: string,
  matchId: string,
  winner: 'A' | 'B',
  reason?: 'DISQUALIFIED',
) =>
  umpirePost<{
    outcome: 'WALKOVER' | 'RETIRED' | 'DISQUALIFIED';
    winner: 'A' | 'B';
    games: [number, number][];
  }>(`${base}/matches/${matchId}/early-end`, reason ? { winner, reason } : { winner }, token);

export const requestTakeover = (token: string, courtId: string) =>
  umpirePost<TakeoverCreated>(`${base}/takeovers`, { courtId }, token);

export const answerTakeover = (token: string, requestId: string, answer: 'ACCEPT' | 'DECLINE') =>
  umpirePost<{ ok: true }>(`${base}/takeovers/${requestId}/answer`, { answer }, token);

/** True when the server said the session is no longer valid (sign in again). */
export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}
