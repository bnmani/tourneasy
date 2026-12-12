import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { UButton, UCard, UHeader, UScreen, UText, usePalette } from '@/components/umpire-ui';
import { ApiError } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { loadMatchState } from '@/lib/match-state';
import { endMatchEarly, isUnauthorized } from '@/lib/umpire-api';
import { useMatchSync } from '@/lib/use-match-sync';
import { useUmpireAuth } from '@/lib/use-umpire-auth';
import { useSideName } from '@/lib/use-side-name';

type Params = { matchId: string; courtNumber?: string; matchNumber?: string };

/**
 * A side cannot play or cannot go on: the umpire picks the winner and the desk confirms. With no
 * points played it is a walkover, otherwise a retirement. If the Referee disqualified the other
 * side, the umpire says so and it goes to the desk as a disqualification.
 */
export default function EarlyEndScreen() {
  const t = useT();
  const p = usePalette();
  const params = useLocalSearchParams<Params>();
  const matchId = params.matchId;
  const sideName = useSideName(matchId);
  const { token, toSignIn } = useUmpireAuth();
  const sync = useMatchSync(matchId, token, toSignIn);
  const [winner, setWinner] = useState<'A' | 'B' | null>(null);
  // The Referee disqualified the other side (misconduct, refusing to play on).
  const [disqualified, setDisqualified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Ask the server for the score again: it decides between walkover and retirement.
  useEffect(() => {
    if (!token) return;
    let current = true;
    loadMatchState(matchId, token)
      .catch(() => undefined)
      .then(() => (current ? sync.refresh() : undefined));
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId, token]);

  const played = (sync.score?.games.length ?? 0) > 0;
  const blocked = !sync.loaded || !sync.score || sync.waiting > 0;

  const send = async () => {
    if (!token || !winner || blocked || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await endMatchEarly(
        token,
        matchId,
        winner,
        disqualified ? 'DISQUALIFIED' : undefined,
      );
      router.replace({
        pathname: '/umpire/waiting',
        params: {
          matchId,
          courtNumber: params.courtNumber ?? '',
          matchNumber: params.matchNumber ?? '',
          games: JSON.stringify(result.games),
          outcome: result.outcome,
          winner: result.winner,
        },
      });
    } catch (e) {
      if (isUnauthorized(e)) toSignIn();
      else if (e instanceof ApiError && e.status === 409)
        setError(t('The desk did not accept this. Check the match with the desk.'));
      else setError(t('Could not send this to the desk. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const option = (side: 'A' | 'B') => {
    const selected = winner === side;
    return (
      <Pressable
        accessibilityRole="radio"
        accessibilityLabel={t('Side {side} wins', { side })}
        accessibilityState={{ selected }}
        onPress={() => setWinner(side)}
      >
        <UCard strong={selected}>
          <View style={styles.option}>
            <View style={styles.flex}>
              <UText bold size={18}>
                {sideName(side)}
              </UText>
            </View>
            <View style={[styles.radio, { borderColor: p.accent }]}>
              {selected ? <View style={[styles.dot, { backgroundColor: p.accent }]} /> : null}
            </View>
          </View>
        </UCard>
      </Pressable>
    );
  };

  return (
    <UScreen scroll>
      <UHeader eyebrow={t('Walkover, retirement or disqualification')} title={t('Who wins?')} />
      {sync.score ? (
        <UText muted>
          {played
            ? t(
                'Points have been played, so this is a retirement. The score so far is kept. Tap the side that wins.',
              )
            : t('No points have been played, so this is a walkover. Tap the side that wins.')}
        </UText>
      ) : null}
      {option('A')}
      {option('B')}
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={t('The Referee disqualified the other side')}
        accessibilityState={{ checked: disqualified }}
        onPress={() => setDisqualified((value) => !value)}
      >
        <UCard strong={disqualified}>
          <View style={styles.option}>
            <View style={styles.flex}>
              <UText bold>{t('The Referee disqualified the other side')}</UText>
              <UText muted size={13}>
                {t('For misconduct or refusing to play on. The desk sees the reason.')}
              </UText>
            </View>
            <View style={[styles.radio, { borderColor: p.accent }]}>
              {disqualified ? <View style={[styles.dot, { backgroundColor: p.accent }]} /> : null}
            </View>
          </View>
        </UCard>
      </Pressable>
      {sync.waiting > 0 ? (
        <UText muted>{t('Waiting to sync. You can send this when every point has synced.')}</UText>
      ) : null}
      {error ? <UText bold>{error}</UText> : null}
      <UButton
        title={t('Send to the desk')}
        onPress={() => void send()}
        disabled={!winner || blocked}
        busy={busy}
      />
      <UButton variant="text" title={t('Cancel')} onPress={() => router.back()} />
    </UScreen>
  );
}

const styles = StyleSheet.create({
  option: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  flex: { flex: 1, gap: 4 },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
