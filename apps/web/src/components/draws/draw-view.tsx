import { getTranslations } from 'next-intl/server';
import { ScrollRegion } from '@/components/ui/scroll-region';
import { cn } from '@/lib/utils';
import type { EventDraw } from '@/server/services/draw-service';
import { drawStandings } from '@/server/services/results-service';
import { fullName, publicName } from '@/server/services/registration-service';

/**
 * Public draws (D83): under-16s by first name and initial. Their surname is replaced by the
 * initial before rendering, so every part of the view shows the short name. Seeds are for the
 * organisers only (D120): they are removed here, so no part of the public view can show them.
 */
function withPublicNames(draws: EventDraw[]): EventDraw[] {
  return draws.map((d) => ({
    ...d,
    entries: d.entries
      .map((entry) => ({ ...entry, seed: null }))
      .map((e) =>
        e.registration
          ? {
              ...e,
              registration: {
                ...e.registration,
                participants: e.registration.participants.map((p) => {
                  const short = publicName(p.player);
                  return short === fullName(p.player)
                    ? p
                    : {
                        ...p,
                        player: {
                          ...p.player,
                          lastNamePrefix: null,
                          lastName: short.slice(p.player.firstName.length + 1),
                        },
                      };
                }),
              },
            }
          : e,
      ),
  }));
}
import { knockoutRoundName } from '@/server/services/schedule-service';

type Entry = EventDraw['entries'][number];
type Match = EventDraw['matches'][number];

function entryLabel(entry: Entry | undefined) {
  if (!entry) return null;
  if (!entry.registration)
    return { bye: true as const, names: [] as string[], clubs: [] as string[] };
  const players = entry.registration.participants.map((p) => p.player);
  return {
    bye: false as const,
    names: players.map((p) => fullName(p)),
    clubs: [
      ...new Set(players.map((p) => p.club?.shortName ?? p.club?.name).filter(Boolean)),
    ] as string[],
  };
}

async function Side({
  entry,
  winner,
  seed,
  scores,
}: {
  entry: Entry | undefined;
  winner: boolean;
  seed: number | null;
  scores: number[];
}) {
  const t = await getTranslations('Draws');
  const label = entryLabel(entry);
  return (
    <div
      className={cn(
        'flex min-h-9 items-center gap-2 px-2.5 py-1.5 text-sm',
        winner && 'font-semibold',
      )}
    >
      {seed ? (
        <span className="w-6 shrink-0 text-xs text-muted-foreground">[{seed}]</span>
      ) : (
        <span className="w-6 shrink-0" />
      )}
      <span className="min-w-0">
        {!label ? (
          <span className="text-muted-foreground">—</span>
        ) : label.bye ? (
          <span className="text-muted-foreground italic">{t('bye')}</span>
        ) : (
          <>
            {label.names.map((n) => (
              <span key={n} className="block truncate">
                {n}
              </span>
            ))}
            {label.clubs.length > 0 && (
              <span className="block truncate text-xs font-normal text-muted-foreground">
                {label.clubs.join(' / ')}
              </span>
            )}
          </>
        )}
      </span>
      {scores.length > 0 && (
        <span className="ml-auto flex shrink-0 gap-1.5 pl-2 tabular-nums">
          {scores.map((n, i) => (
            <span key={i} className="w-5 text-right">
              {n}
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

async function MatchCard({ match, entries }: { match: Match; entries: Map<string, Entry> }) {
  const t = await getTranslations('Draws');
  const a = match.entryAId ? entries.get(match.entryAId) : undefined;
  const b = match.entryBId ? entries.get(match.entryBId) : undefined;
  return (
    <div className="w-60 divide-y rounded-md border bg-card shadow-xs">
      <Side
        entry={a}
        seed={a?.seed ?? null}
        scores={match.sets.map((x) => x.scoreA)}
        winner={!!match.winnerEntryId && match.winnerEntryId === a?.id}
      />
      <Side
        entry={b}
        seed={b?.seed ?? null}
        scores={match.sets.map((x) => x.scoreB)}
        winner={!!match.winnerEntryId && match.winnerEntryId === b?.id}
      />
      {match.status === 'WALKOVER' && (
        <p className="px-2.5 py-1 text-xs text-muted-foreground">{t('walkover')}</p>
      )}
      {match.status === 'RETIRED' && (
        <p className="px-2.5 py-1 text-xs text-muted-foreground">{t('retired')}</p>
      )}
      {match.status === 'DISQUALIFIED' && (
        <p className="px-2.5 py-1 text-xs text-muted-foreground">{t('disqualified')}</p>
      )}
    </div>
  );
}

async function Bracket({
  matches,
  entries,
  bracket,
  heading: RoundHeading = 'h4',
}: {
  matches: Match[];
  entries: Map<string, Entry>;
  bracket: 'W' | 'L';
  /** Level of the round titles: h3 when no heading sits above the bracket. */
  heading?: 'h3' | 'h4';
}) {
  const t = await getTranslations('Draws');
  const own = matches.filter((m) => m.bracket === bracket);
  const rounds = [...new Set(own.map((m) => m.round))].sort((x, y) => x - y);
  const last = rounds[rounds.length - 1];
  const name = (round: number) =>
    bracket === 'L'
      ? t('losersRound', { round })
      : knockoutRoundName(last! - round, round, (key, params) =>
          t(key as 'final', params as never),
        );
  return (
    <ScrollRegion label={t('bracketRegion')} className="pb-2">
      <div className="flex gap-6">
        {rounds.map((round) => (
          <div key={round} className="flex shrink-0 flex-col">
            <RoundHeading className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {name(round)}
            </RoundHeading>
            <div className="flex flex-1 flex-col justify-around gap-3">
              {own
                .filter((m) => m.round === round)
                .map((m) => (
                  <MatchCard key={m.id} match={m} entries={entries} />
                ))}
            </div>
          </div>
        ))}
      </div>
    </ScrollRegion>
  );
}

async function RoundList({ draw, entries }: { draw: EventDraw; entries: Map<string, Entry> }) {
  const t = await getTranslations('Draws');
  const rounds = [...new Set(draw.matches.map((m) => m.round))].sort((x, y) => x - y);
  return (
    <div className="space-y-4">
      {rounds.map((round) => (
        <div key={round}>
          <h4 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t('round', { round })}
          </h4>
          <div className="flex flex-wrap gap-3">
            {draw.matches
              .filter((m) => m.round === round)
              .map((m) => (
                <MatchCard key={m.id} match={m} entries={entries} />
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Renders the draws of one event: brackets, groups with their matches, or rounds of pairings. */
export async function DrawView({
  draws: given,
  publicView = false,
}: {
  draws: EventDraw[];
  publicView?: boolean;
}) {
  const draws = publicView ? withPublicNames(given) : given;
  const t = await getTranslations('Draws');
  if (draws.length === 0) return null;
  const type = draws[0]!.type;
  const hasKnockoutStage = draws.some((d) => d.stage === 'KNOCKOUT');
  return (
    <div className="space-y-8">
      {draws.map((draw) => {
        const entries = new Map(draw.entries.map((e) => [e.id, e]));
        if (draw.type === 'KNOCKOUT' || draw.type === 'DOUBLE_KNOCKOUT') {
          const final = draw.matches.find((m) => m.bracket === 'F');
          return (
            <div key={draw.id} className="space-y-6">
              {draw.stage === 'KNOCKOUT' && (
                <h3 className="font-heading text-lg font-semibold">{t('knockoutStage')}</h3>
              )}
              {draw.type === 'DOUBLE_KNOCKOUT' && (
                <h3 className="font-semibold">{t('winnersBracket')}</h3>
              )}
              <Bracket
                matches={draw.matches}
                entries={entries}
                bracket="W"
                heading={draw.stage === 'KNOCKOUT' || draw.type === 'DOUBLE_KNOCKOUT' ? 'h4' : 'h3'}
              />
              {draw.type === 'DOUBLE_KNOCKOUT' && (
                <>
                  <h3 className="font-semibold">{t('losersBracket')}</h3>
                  <Bracket matches={draw.matches} entries={entries} bracket="L" />
                  {final && (
                    <div>
                      <h3 className="mb-2 font-semibold">{t('grandFinal')}</h3>
                      <MatchCard match={final} entries={entries} />
                    </div>
                  )}
                </>
              )}
            </div>
          );
        }
        return (
          <section key={draw.id} className="space-y-4 rounded-lg border p-4">
            <h3 className="font-heading text-lg font-semibold">
              {draw.name
                ? t('group', { name: draw.name })
                : type === 'HYBRID_ROUND_ROBIN_KNOCKOUT'
                  ? t('hybrid')
                  : t('roundRobin')}
            </h3>
            <StandingsTable draw={draw} entries={entries} />
            <RoundList draw={draw} entries={entries} />
          </section>
        );
      })}
      {type === 'GROUPS_KNOCKOUT' && !hasKnockoutStage && (
        <p className="text-sm text-muted-foreground">{t('knockoutFollowsGroups')}</p>
      )}
      {type === 'HYBRID_ROUND_ROBIN_KNOCKOUT' && !hasKnockoutStage && (
        <p className="text-sm text-muted-foreground">{t('knockoutFollowsRanking')}</p>
      )}
    </div>
  );
}

async function StandingsTable({ draw, entries }: { draw: EventDraw; entries: Map<string, Entry> }) {
  const t = await getTranslations('Draws');
  const rows = drawStandings(draw);
  return (
    <ScrollRegion label={t('standingsRegion')}>
      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground uppercase">
          <tr className="border-b">
            <th className="py-1.5 pr-2 text-left">#</th>
            <th className="py-1.5 pr-2 text-left">{t('entry')}</th>
            <th className="px-2 py-1.5 text-right" title={t('playedLong')}>
              {t('played')}
            </th>
            <th className="px-2 py-1.5 text-right" title={t('wonLong')}>
              {t('won')}
            </th>
            <th className="px-2 py-1.5 text-right" title={t('gamesLong')}>
              {t('games')}
            </th>
            <th className="hidden py-1.5 pl-2 text-right sm:table-cell" title={t('pointsLong')}>
              {t('points')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r, i) => {
            const l = entryLabel(entries.get(r.id))!;
            const e = entries.get(r.id);
            return (
              <tr key={r.id}>
                <td className="py-1.5 pr-2 text-muted-foreground">{i + 1}</td>
                <td className="py-1.5 pr-2">
                  {e?.seed ? <span className="text-muted-foreground">[{e.seed}] </span> : null}
                  {l.names.join(' / ')}
                  {l.clubs.length > 0 && (
                    <span className="block text-xs text-muted-foreground">
                      {l.clubs.join(' / ')}
                    </span>
                  )}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{r.played}</td>
                <td className="px-2 py-1.5 text-right font-semibold tabular-nums">{r.won}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">
                  {r.gamesFor}-{r.gamesAgainst}
                </td>
                <td className="hidden py-1.5 pl-2 text-right tabular-nums sm:table-cell">
                  {r.pointsFor}-{r.pointsAgainst}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollRegion>
  );
}
