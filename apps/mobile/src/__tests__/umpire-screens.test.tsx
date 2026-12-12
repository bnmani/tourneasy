import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import CourtsScreen from '@/app/umpire/courts';
import FinishScreen from '@/app/umpire/finish';
import MatchScreen from '@/app/umpire/match/[matchId]';
import ScoringScreen from '@/app/umpire/scoring';
import ServeScreen from '@/app/umpire/serve';
import { apiGet, apiPost } from '@/lib/api';
import { LocaleProvider } from '@/lib/i18n';
import { enqueue } from '@/lib/score-queue';
import { UmpireSessionProvider } from '@/lib/umpire-session';
import { ThemeProvider } from '@/theme';

jest.mock('expo-crypto', () => {
  let n = 0;
  return { randomUUID: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` };
});

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/lib/api', () => ({
  ...jest.requireActual('@/lib/api'),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
}));

let mockParams: Record<string, string> = {};
const mockRouter = {
  replace: jest.fn(),
  push: jest.fn(),
  back: jest.fn(),
  dismissTo: jest.fn(),
};
/** Runs the screen's focus effects again, as swiping back onto it does. */
let mockRefocus: () => void = () => undefined;
jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual('react');
    useEffect(() => {
      // Like the real router, stop the previous run of the effect before running it again.
      let cleanup = effect();
      mockRefocus = () => {
        if (typeof cleanup === 'function') cleanup();
        cleanup = effect();
      };
      return () => {
        if (typeof cleanup === 'function') cleanup();
      };
    }, [effect]);
  },
}));

const get = apiGet as jest.Mock;
const post = apiPost as jest.Mock;
const M = '11111111-1111-4111-8111-111111111111';

const serverState = (over: Record<string, unknown> = {}) => ({
  status: 'IN_PROGRESS',
  version: 1,
  games: [],
  serving: 'A',
  lastSeq: 0,
  ...over,
});

function renderScreen(ui: ReactElement) {
  return render(
    <LocaleProvider>
      <ThemeProvider>
        <UmpireSessionProvider initial={{ token: 'sess', umpireId: 'u1', expiresAt: '2099-01-01' }}>
          {ui}
        </UmpireSessionProvider>
      </ThemeProvider>
    </LocaleProvider>,
  );
}

beforeEach(async () => {
  await AsyncStorage.clear();
  get.mockReset();
  get.mockResolvedValue(serverState());
  post.mockReset();
  mockRouter.replace.mockReset();
  mockRouter.push.mockReset();
  mockParams = {};
});

describe('court picker', () => {
  it("shows only the umpire's visible states", async () => {
    get.mockResolvedValue({
      courts: [
        { id: 'c1', number: 1, name: null, status: 'HELD', holderName: 'Ravi K.', match: null },
        {
          id: 'c2',
          number: 2,
          name: null,
          status: 'HELD_BY_ME',
          holderName: 'Anna K.',
          match: { id: M, status: 'CALLED', round: 1, matchNumber: 12 },
        },
        { id: 'c3', number: 3, name: null, status: 'FREE', holderName: null, match: null },
        {
          id: 'c4',
          number: 4,
          name: null,
          status: 'FREE',
          holderName: null,
          match: { id: 'm4', status: 'CALLED', round: 1, matchNumber: 15 },
        },
      ],
    });
    renderScreen(<CourtsScreen />);
    expect(await screen.findByText('Being scored by Ravi K.')).toBeTruthy();
    expect(screen.getByText('Take over')).toBeTruthy();
    expect(screen.getByText('Your court')).toBeTruthy();
    expect(screen.getAllByText('Waiting for the desk')).toHaveLength(1);
    expect(screen.getByText('Match #15')).toBeTruthy();
    // The courts call sends the session token only as a bearer, nothing in the path.
    expect(get).toHaveBeenCalledWith('/umpire/courts', undefined, 'sess', {
      'X-Device-Id': expect.any(String),
    });
  });
});

describe('player names', () => {
  const court = {
    id: 'c9',
    number: 9,
    name: null,
    status: 'FREE',
    holderName: null,
    match: {
      id: M,
      status: 'IN_PROGRESS',
      round: 1,
      matchNumber: 7,
      sideA: 'Sara Dekker / Emma Mulder',
      sideB: 'Sophie Bos',
    },
  };

  it('are on the court list and carry on to the serve choice', async () => {
    get.mockResolvedValue({ courts: [court] });
    const list = renderScreen(<CourtsScreen />);
    expect(await screen.findByText('Sara Dekker / Emma Mulder')).toBeTruthy();
    expect(screen.getByText('Sophie Bos')).toBeTruthy();
    list.unmount();

    mockParams = { matchId: M };
    renderScreen(<ServeScreen />);
    expect(screen.getByText('Sara Dekker / Emma Mulder')).toBeTruthy();
    expect(screen.getByText('Sophie Bos')).toBeTruthy();
  });
});

describe('serve choice', () => {
  it('is sent before scoring starts', async () => {
    mockParams = { matchId: M, courtNumber: '2', matchNumber: '12' };
    post.mockResolvedValue({ ok: true });
    renderScreen(<ServeScreen />);
    fireEvent.press(screen.getByLabelText('Side B serves first'));
    fireEvent.press(screen.getByText('Start scoring'));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith(`/umpire/matches/${M}/start`, { serving: 'B' }, 'sess', {
      'X-Device-Id': expect.any(String),
    });
    expect(post.mock.invocationCallOrder[0]!).toBeLessThan(
      mockRouter.replace.mock.invocationCallOrder[0]!,
    );
  });

  it('does not open scoring when the start call fails', async () => {
    mockParams = { matchId: M };
    post.mockRejectedValue(new Error('offline'));
    renderScreen(<ServeScreen />);
    fireEvent.press(screen.getByText('Start scoring'));
    expect(await screen.findByText('Could not start the match. Try again.')).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe('server-driven score', () => {
  const point = { id: 'p1', seq: 1, kind: 'POINT' as const, side: 'A' as const };

  it('shows the server score and replaces it when a reply carries a different one', async () => {
    mockParams = { matchId: M };
    get.mockResolvedValue(serverState({ games: [[3, 2]], lastSeq: 5 }));
    await enqueue(M, { ...point, seq: 6 });
    post.mockResolvedValue({ applied: 1, serving: 'B', games: [[9, 4]], version: 2, lastSeq: 6 });
    renderScreen(<ScoringScreen />);
    await waitFor(() => expect(screen.getAllByText('9').length).toBeGreaterThan(0));
    expect(screen.getAllByText('4').length).toBeGreaterThan(0);
    expect(screen.queryByText('3')).toBeNull();
  });

  it('a new phone with an empty counter numbers the first tap above the server lastSeq', async () => {
    mockParams = { matchId: M };
    get.mockResolvedValue(serverState({ lastSeq: 7 }));
    post.mockRejectedValue(Object.assign(new Error('x'), { status: null }));
    renderScreen(<ScoringScreen />);
    await waitFor(() =>
      expect(screen.getByLabelText('Point for side A').props.accessibilityState.disabled).toBe(
        false,
      ),
    );
    fireEvent.press(screen.getByLabelText('Point for side A'));
    await screen.findByText(/1 waiting to sync/);
    const queued = JSON.parse((await AsyncStorage.getItem(`score-queue:${M}`)) as string);
    expect(queued[0].seq).toBe(8);
  });

  it('does not let a tap in before the server state is known', async () => {
    mockParams = { matchId: M };
    get.mockRejectedValue(new Error('offline'));
    renderScreen(<ScoringScreen />);
    expect(await screen.findByText(/Cannot reach the server/)).toBeTruthy();
    expect(screen.getByLabelText('Point for side A').props.accessibilityState.disabled).toBe(true);
  });

  it('the confirm popup shows the server games', async () => {
    mockParams = { matchId: M };
    get.mockResolvedValue(serverState({ games: [[21, 18]] }));
    renderScreen(<FinishScreen />);
    expect(await screen.findByText('21')).toBeTruthy();
    expect(screen.getByText('18')).toBeTruthy();
  });
});

describe('game and match over', () => {
  it('moves to the next game by itself, with the winner serving', async () => {
    mockParams = { matchId: M };
    get.mockResolvedValue(
      serverState({ games: [[21, 8]], serving: 'A', bestOf: 3, gameOver: true, matchOver: false }),
    );
    renderScreen(<ScoringScreen />);
    expect(await screen.findByText('Game 1 won 21–8. Game 2 is ready.')).toBeTruthy();
    expect(screen.getByText('Game 2 of 3')).toBeTruthy();
    // Game 1 stays on the card and game 2 starts at 0-0.
    expect(screen.getByText('21')).toBeTruthy();
    expect(screen.getByText('8')).toBeTruthy();
    expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(4);
    expect(screen.getByText('● serving')).toBeTruthy();
    expect(screen.getByLabelText('Point for side A').props.accessibilityState.disabled).toBe(false);
  });

  it('puts the winning score first when side B won the game', async () => {
    mockParams = { matchId: M };
    get.mockResolvedValue(
      serverState({ games: [[9, 21]], serving: 'B', bestOf: 3, gameOver: true }),
    );
    renderScreen(<ScoringScreen />);
    expect(await screen.findByText('Game 1 won 21–9. Game 2 is ready.')).toBeTruthy();
  });

  it('says nothing about a game being over while it is still being played', async () => {
    mockParams = { matchId: M };
    get.mockResolvedValue(serverState({ games: [[20, 8]], bestOf: 3 }));
    renderScreen(<ScoringScreen />);
    await screen.findByText('Game 1 of 3');
    expect(screen.queryByText(/is ready/)).toBeNull();
    expect(screen.queryByText(/match is decided/)).toBeNull();
  });

  it('says the match is decided, and stops taking points, once a side has won', async () => {
    mockParams = { matchId: M };
    get.mockResolvedValue(
      serverState({
        games: [
          [21, 8],
          [21, 5],
        ],
        bestOf: 3,
        matchOver: true,
      }),
    );
    renderScreen(<ScoringScreen />);
    expect(
      await screen.findByText('The match is decided. Tap Finish match to send the score.'),
    ).toBeTruthy();
    expect(screen.queryByText(/is ready/)).toBeNull();
    expect(screen.getByLabelText('Point for side A').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByLabelText('Point for side B').props.accessibilityState.disabled).toBe(true);
    // And they look switched off.
    expect(screen.getByLabelText('Point for side A')).toHaveStyle({ opacity: 0.45 });
  });

  it('follows the number of games the event plays', async () => {
    mockParams = { matchId: M };
    get.mockResolvedValue(serverState({ games: [[3, 1]], bestOf: 1 }));
    renderScreen(<ScoringScreen />);
    expect(await screen.findByText('Game 1 of 1')).toBeTruthy();
  });
});

describe('match overview', () => {
  it('shows the score so far, game by game', async () => {
    mockParams = { matchId: M, matchNumber: '1', round: '1' };
    get.mockResolvedValue(
      serverState({
        games: [
          [21, 8],
          [3, 1],
        ],
        lastSeq: 40,
        umpireStartServer: 'A',
      }),
    );
    renderScreen(<MatchScreen />);
    expect(await screen.findByText('Continue scoring')).toBeTruthy();
    expect(screen.getAllByText('21')).toHaveLength(1);
    expect(screen.getByText('8')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getByText('1')).toBeTruthy();
  });

  it('shows no scores before the first point', async () => {
    mockParams = { matchId: M, matchNumber: '1', round: '1' };
    get.mockResolvedValue(serverState({ games: [], lastSeq: 1, umpireStartServer: 'A' }));
    renderScreen(<MatchScreen />);
    expect(await screen.findByText('Continue scoring')).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
  });
});

describe('sync status', () => {
  it('shows a tap waiting to sync in the card header, which keeps its place', async () => {
    mockParams = { matchId: M };
    // A send still in flight: the tap is waiting, but nothing has failed.
    let answer: (reply: unknown) => void = () => undefined;
    post.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderScreen(<ScoringScreen />);
    const status = await screen.findByTestId('sync-status');
    expect(status).toHaveTextContent(/Live/);
    await waitFor(() =>
      expect(screen.getByLabelText('Point for side A').props.accessibilityState.disabled).toBe(
        false,
      ),
    );
    fireEvent.press(screen.getByLabelText('Point for side A'));
    expect(await screen.findByText(/1 waiting to sync/)).toBeTruthy();
    // One place on the card, not a banner above it: the same element now says it is waiting.
    expect(screen.getAllByText(/waiting to sync/)).toHaveLength(1);
    expect(screen.getByTestId('sync-status')).toBe(status);
    expect(status).toHaveTextContent(/1 waiting to sync/);
    // Let the send finish, so it does not stay in flight for the tests after this one.
    answer({ applied: 1, serving: 'A', games: [[1, 0]], version: 2, lastSeq: 1 });
    await waitFor(() => expect(screen.getByTestId('sync-status')).toHaveTextContent(/Live/), {
      timeout: 5000,
    });
    expect(screen.queryByText(/waiting to sync/)).toBeNull();
  });
});

describe('scoring and finishing', () => {
  const point = { id: 'p1', seq: 1, kind: 'POINT' as const, side: 'A' as const };

  it('disables Finish while events are pending and says it is waiting to sync', async () => {
    mockParams = { matchId: M, courtNumber: '2', matchNumber: '12' };
    await enqueue(M, point);
    post.mockRejectedValue(Object.assign(new Error('x'), { status: null }));
    renderScreen(<ScoringScreen />);
    expect(await screen.findByText(/1 waiting to sync/)).toBeTruthy();
    expect(screen.getByLabelText('Finish match').props.accessibilityState.disabled).toBe(true);
  });

  it('enables Finish when nothing is waiting', async () => {
    mockParams = { matchId: M };
    renderScreen(<ScoringScreen />);
    await waitFor(() =>
      expect(screen.getByLabelText('Finish match').props.accessibilityState.disabled).toBe(false),
    );
  });

  it('a tap is saved with a seq before it is sent', async () => {
    mockParams = { matchId: M };
    post.mockRejectedValue(Object.assign(new Error('x'), { status: null }));
    renderScreen(<ScoringScreen />);
    fireEvent.press(await screen.findByLabelText('Point for side A'));
    expect(await screen.findByText(/1 waiting to sync/)).toBeTruthy();
    expect(await AsyncStorage.getItem(`seq-counter:${M}`)).toBe('1');
  });

  it('shows a rejected tap with a dismiss action', async () => {
    mockParams = { matchId: M };
    await AsyncStorage.setItem(
      `score-queue-rejected:${M}`,
      JSON.stringify([{ event: point, reason: 'matchFinished' }]),
    );
    renderScreen(<ScoringScreen />);
    expect(await screen.findByText(/The desk did not accept 1 tap/)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Dismiss'));
    await waitFor(() => expect(screen.queryByText(/The desk did not accept/)).toBeNull(), {
      timeout: 3000,
    });
    expect(await AsyncStorage.getItem(`score-queue-rejected:${M}`)).toBeNull();
  });

  it('a blocked 401 sends the umpire back to sign in', async () => {
    mockParams = { matchId: M };
    await enqueue(M, point);
    const { ApiError } = jest.requireActual('@/lib/api') as typeof import('@/lib/api');
    post.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'UNAUTHORIZED'));
    renderScreen(<ScoringScreen />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/umpire/sign-in'));
  });

  it('a permanent 409 keeps the tap and tells the umpire to contact the desk', async () => {
    mockParams = { matchId: M };
    await enqueue(M, point);
    const { ApiError } = jest.requireActual('@/lib/api') as typeof import('@/lib/api');
    post.mockRejectedValue(new ApiError(409, 'RESULT_CONFLICT', 'RESULT_CONFLICT'));
    renderScreen(<ScoringScreen />);
    expect(await screen.findByText(/cannot be synced, contact the desk/)).toBeTruthy();
    expect(await AsyncStorage.getItem(`score-queue:${M}`)).not.toBeNull();
  });

  it('a corrupt queue is cleared only after the umpire confirms it was noted', async () => {
    mockParams = { matchId: M };
    await AsyncStorage.setItem(`score-queue:${M}`, '{bad');
    renderScreen(<ScoringScreen />);
    expect(await screen.findByText(/1 unreadable record/)).toBeTruthy();
    const clear = screen.getByLabelText('Clear unreadable records');
    expect(clear.props.accessibilityState.disabled).toBe(true);
    fireEvent.press(screen.getByLabelText('I have noted it'));
    fireEvent.press(screen.getByLabelText('Clear unreadable records'));
    await waitFor(() => expect(screen.queryByText(/unreadable record/)).toBeNull());
  });

  it('the confirm popup finishes only when the queue is empty', async () => {
    mockParams = { matchId: M };
    await enqueue(M, point);
    post.mockRejectedValue(Object.assign(new Error('x'), { status: null }));
    renderScreen(<FinishScreen />);
    await screen.findByText(/Waiting to sync/);
    expect(screen.getByLabelText('Yes, scores are final').props.accessibilityState.disabled).toBe(
      true,
    );
  });

  it('the confirm popup sends finish and opens the waiting screen', async () => {
    mockParams = { matchId: M };
    post.mockResolvedValue({ status: 'AWAITING_DESK', games: [[21, 5]] });
    renderScreen(<FinishScreen />);
    await waitFor(() =>
      expect(screen.getByLabelText('Yes, scores are final').props.accessibilityState.disabled).toBe(
        false,
      ),
    );
    fireEvent.press(screen.getByLabelText('Yes, scores are final'));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith(`/umpire/matches/${M}/finish`, {}, 'sess', {
      'X-Device-Id': expect.any(String),
    });
  });
});

describe('match screen serve choice', () => {
  const MatchScreen = require('@/app/umpire/match/[matchId]').default;
  const open = (over: Record<string, unknown>) => {
    const status = String(over.status ?? 'IN_PROGRESS');
    mockParams = { matchId: M, courtNumber: '2', matchNumber: '12', status };
    get.mockResolvedValue(serverState(over));
    renderScreen(<MatchScreen />);
  };

  it('offers the serve choice for an IN_PROGRESS match with no start server and no events', async () => {
    open({ umpireStartServer: null, lastSeq: 0 });
    expect(await screen.findByText('Start match')).toBeTruthy();
    expect(screen.queryByText('Continue scoring')).toBeNull();
  });

  it('skips the serve choice when a start server is stored', async () => {
    open({ umpireStartServer: 'B', lastSeq: 0 });
    expect(await screen.findByText('Continue scoring')).toBeTruthy();
    expect(screen.queryByText('Start match')).toBeNull();
  });

  it('skips the serve choice when the match has events', async () => {
    open({ umpireStartServer: null, lastSeq: 3 });
    expect(await screen.findByText('Continue scoring')).toBeTruthy();
    expect(screen.queryByText('Start match')).toBeNull();
  });

  it('reads the match again when the umpire swipes back to it', async () => {
    open({ umpireStartServer: null, lastSeq: 0 });
    expect(await screen.findByText('Start match')).toBeTruthy();
    get.mockResolvedValue(serverState({ umpireStartServer: 'A', lastSeq: 4 }));
    act(() => mockRefocus());
    expect(await screen.findByText('Continue scoring')).toBeTruthy();
  });

  it.each(['SCHEDULED', 'CALLED'])(
    'a %s match waits for the desk and has no Start button',
    async (status) => {
      open({ status, umpireStartServer: null, lastSeq: 0 });
      expect(
        await screen.findByText('This match is waiting for the desk to start it.'),
      ).toBeTruthy();
      await waitFor(() => expect(get).toHaveBeenCalled());
      expect(screen.queryByText('Start match')).toBeNull();
      expect(screen.queryByText('Continue scoring')).toBeNull();
    },
  );

  it('an AWAITING_DESK match has no Start button', async () => {
    open({ status: 'AWAITING_DESK', umpireStartServer: null, lastSeq: 0 });
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(await screen.findByText('Change court')).toBeTruthy();
    expect(screen.queryByText('Start match')).toBeNull();
  });
});

describe('back to the court list', () => {
  const WaitingScreen = require('@/app/umpire/waiting').default;

  // A replace would keep the finished match underneath, one swipe away.
  it('closes the screens above it', () => {
    mockParams = { matchId: M, matchNumber: '12', games: '[[21,5]]' };
    renderScreen(<WaitingScreen />);
    fireEvent.press(screen.getByLabelText('Back to court list'));
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/umpire/courts');
  });
});

describe('returning to the court list', () => {
  it('loads the courts again', async () => {
    const court = (number: number) => ({
      courts: [{ id: 'c', number, name: null, status: 'FREE', holderName: null, match: null }],
    });
    get.mockResolvedValue(court(3));
    renderScreen(<CourtsScreen />);
    expect(await screen.findByText('3')).toBeTruthy();
    get.mockResolvedValue(court(7));
    act(() => mockRefocus());
    expect(await screen.findByText('7')).toBeTruthy();
  });
});

describe('court list refreshes by itself', () => {
  afterEach(() => jest.useRealTimers());

  it('shows a match the desk puts on a court without leaving the screen', async () => {
    const court = (match: object | null) => ({
      courts: [{ id: 'c', number: 3, name: null, status: 'FREE', holderName: null, match }],
    });
    get.mockResolvedValue(court(null));
    jest.useFakeTimers();
    renderScreen(<CourtsScreen />);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });
    expect(screen.getByText('Waiting for the desk')).toBeTruthy();

    get.mockResolvedValue(court({ id: 'm9', status: 'CALLED', round: 1, matchNumber: 9 }));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5000);
    });
    expect(screen.getByText('Match #9')).toBeTruthy();
  });
});

describe('walkover and retirement', () => {
  const EarlyEndScreen = require('@/app/umpire/early-end').default;
  const MatchScreen = require('@/app/umpire/match/[matchId]').default;
  const WaitingScreen = require('@/app/umpire/waiting').default;
  const send = () => screen.getByLabelText('Send to the desk');
  const sendDisabled = () => send().props.accessibilityState.disabled;

  it('with no points is a walkover, sent once the winner is chosen', async () => {
    mockParams = { matchId: M, matchNumber: '12' };
    post.mockResolvedValue({
      status: 'AWAITING_DESK',
      outcome: 'WALKOVER',
      winner: 'B',
      games: [],
    });
    renderScreen(<EarlyEndScreen />);
    expect(await screen.findByText(/this is a walkover/)).toBeTruthy();
    expect(sendDisabled()).toBe(true);
    fireEvent.press(screen.getByLabelText('Side B wins'));
    await waitFor(() => expect(sendDisabled()).toBe(false));
    fireEvent.press(send());
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith(
      `/umpire/matches/${M}/early-end`,
      { winner: 'B' },
      'sess',
      expect.anything(),
    );
    expect(mockRouter.replace.mock.calls[0][0]).toMatchObject({
      pathname: '/umpire/waiting',
      params: { outcome: 'WALKOVER', winner: 'B' },
    });
  });

  it('with points played is a retirement', async () => {
    mockParams = { matchId: M };
    get.mockResolvedValue(serverState({ games: [[4, 2]], lastSeq: 6 }));
    renderScreen(<EarlyEndScreen />);
    expect(await screen.findByText(/this is a retirement/)).toBeTruthy();
  });

  it('sends a disqualification when the Referee disqualified the other side', async () => {
    mockParams = { matchId: M, matchNumber: '12' };
    get.mockResolvedValue(serverState({ games: [[4, 2]], lastSeq: 6 }));
    post.mockResolvedValue({
      status: 'AWAITING_DESK',
      outcome: 'DISQUALIFIED',
      winner: 'A',
      games: [[4, 2]],
    });
    renderScreen(<EarlyEndScreen />);
    expect(await screen.findByText(/this is a retirement/)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Side A wins'));
    fireEvent.press(screen.getByLabelText('The Referee disqualified the other side'));
    await waitFor(() => expect(sendDisabled()).toBe(false));
    fireEvent.press(send());
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith(
      `/umpire/matches/${M}/early-end`,
      { winner: 'A', reason: 'DISQUALIFIED' },
      'sess',
      expect.anything(),
    );
    expect(mockRouter.replace.mock.calls[0][0]).toMatchObject({
      params: { outcome: 'DISQUALIFIED', winner: 'A' },
    });
  });

  it('the waiting screen names a disqualification', async () => {
    mockParams = { matchId: 'unnamed', outcome: 'DISQUALIFIED', winner: 'A', games: '[[4,2]]' };
    renderScreen(<WaitingScreen />);
    expect(screen.getByText('Disqualification sent to the desk')).toBeTruthy();
  });

  it('waits until every point has reached the server', async () => {
    mockParams = { matchId: M };
    await enqueue(M, { id: 'p1', seq: 1, kind: 'POINT', side: 'A' });
    post.mockRejectedValue(Object.assign(new Error('x'), { status: null }));
    renderScreen(<EarlyEndScreen />);
    expect(await screen.findByText(/Waiting to sync/)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Side A wins'));
    expect(sendDisabled()).toBe(true);
  });

  it('is offered while scoring', async () => {
    mockParams = { matchId: M };
    renderScreen(<ScoringScreen />);
    fireEvent.press(await screen.findByLabelText('Walkover or retirement'));
    expect(mockRouter.push.mock.calls[0][0]).toMatchObject({ pathname: '/umpire/early-end' });
  });

  it('is offered before the match is started, for a player who did not show up', async () => {
    mockParams = { matchId: M, status: 'IN_PROGRESS' };
    get.mockResolvedValue(serverState({ umpireStartServer: null, lastSeq: 0 }));
    renderScreen(<MatchScreen />);
    fireEvent.press(await screen.findByLabelText('Walkover or retirement'));
    expect(mockRouter.push.mock.calls[0][0]).toMatchObject({ pathname: '/umpire/early-end' });
  });

  it('the waiting screen says what was sent and who wins', () => {
    // A match with no player names remembered from the court list.
    mockParams = { matchId: 'unnamed', outcome: 'WALKOVER', winner: 'B', games: '[]' };
    renderScreen(<WaitingScreen />);
    expect(screen.getByText('Walkover sent to the desk')).toBeTruthy();
    expect(screen.getByText('Side B wins')).toBeTruthy();
  });
});
