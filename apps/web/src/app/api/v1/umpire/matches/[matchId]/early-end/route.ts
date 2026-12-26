import { z } from 'zod';
import {
  parseBody,
  requireUmpire,
  sideSchema,
  umpireHandler,
  umpireJson,
  uuidParam,
} from '@/server/lib/umpire-api';
import { endMatchEarly } from '@/server/services/umpire-scoring-service';

const body = z
  .object({ winner: sideSchema, reason: z.literal('DISQUALIFIED').optional() })
  .strict();

/**
 * POST /api/v1/umpire/matches/[matchId]/early-end — { winner: 'A' | 'B', reason?: 'DISQUALIFIED' }.
 * Sends a walkover (no points played), a retirement or, with the reason, a disqualification to
 * the desk.
 */
export const POST = umpireHandler(
  async (request, { params }: { params: Promise<{ matchId: string }> }) => {
    const session = await requireUmpire(request);
    const matchId = uuidParam((await params).matchId);
    const { winner, reason } = await parseBody(request, body);
    return umpireJson(await endMatchEarly(session.umpireId, matchId, winner, reason));
  },
);
