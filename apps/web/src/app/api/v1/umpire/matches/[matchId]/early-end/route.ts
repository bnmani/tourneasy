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

const body = z.object({ winner: sideSchema }).strict();

/**
 * POST /api/v1/umpire/matches/[matchId]/early-end — { winner: 'A' | 'B' }. Sends a walkover (no
 * points played) or a retirement to the desk.
 */
export const POST = umpireHandler(
  async (request, { params }: { params: Promise<{ matchId: string }> }) => {
    const session = await requireUmpire(request);
    const matchId = uuidParam((await params).matchId);
    const { winner } = await parseBody(request, body);
    return umpireJson(await endMatchEarly(session.umpireId, matchId, winner));
  },
);
