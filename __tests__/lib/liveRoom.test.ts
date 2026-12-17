/**
 * Salons vocaux (024) : logique pure de lib/liveRoom.ts et du client live-token.
 */
import {
  ROOM_STAGE_MAX,
  applyHostAction,
  canSpeak,
  hostActionLabelKey,
  hostActionsFor,
  layoutRoom,
  mapMemberRow,
  roomErrorKey,
  type RoomMember,
} from '@/lib/liveRoom';
import { liveTokenErrorKey, mapLiveTokenFailure, parseLiveTokenResponse } from '@/lib/liveToken';
import { getSupabase } from '@/lib/supabase';
import fr from '@/locales/fr';

jest.mock('@/lib/supabase', () => ({
  getSupabase: jest.fn(),
}));

const HOST = '11111111-1111-4111-8111-111111111111';
const A = '22222222-2222-4222-8222-222222222222';
const B = '33333333-3333-4333-8333-333333333333';
const LIVE = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function m(over: Partial<RoomMember>): RoomMember {
  return {
    id: over.userId ?? A,
    liveId: LIVE,
    userId: A,
    role: 'listener',
    handRaisedAt: null,
    approvedAt: null,
    mutedAt: null,
    createdAt: '2026-12-16T10:00:00Z',
    handle: '@membre',
    displayName: null,
    avatarUrl: null,
    ...over,
  };
}

function frValue(key: string): unknown {
  return key.split('.').reduce<unknown>((node, k) => (node as Record<string, unknown> | undefined)?.[k], fr);
}

describe('mapMemberRow', () => {
  it('lit une ligne PostgREST avec le profil', () => {
    const r = mapMemberRow({
      id: 'x',
      live_id: LIVE,
      user_id: A,
      role: 'speaker',
      hand_raised_at: '2026-12-16T10:00:00Z',
      approved_at: '2026-12-16T10:01:00Z',
      muted_at: null,
      created_at: '2026-12-16T09:00:00Z',
      profiles: { username: 'awa', display_name: 'Awa', avatar_url: 'https://x/a.jpg' },
    });
    expect(r).toMatchObject({ role: 'speaker', handle: '@awa', displayName: 'Awa', avatarUrl: 'https://x/a.jpg' });
    // Main levée ignorée hors auditeur.
    expect(r?.handRaisedAt).toBeNull();
  });
  it('rôle inconnu → auditeur ; ligne incomplète → null', () => {
    expect(mapMemberRow({ id: 'x', live_id: LIVE, user_id: A, role: 'admin' })?.role).toBe('listener');
    expect(mapMemberRow({ id: 'x', live_id: LIVE })).toBeNull();
    expect(mapMemberRow(null)).toBeNull();
  });
});

describe('canSpeak', () => {
  it('hôte toujours ; intervenant accepté et non coupé seulement', () => {
    expect(canSpeak(m({ role: 'host' }))).toBe(true);
    expect(canSpeak(m({ role: 'speaker', approvedAt: 'x' }))).toBe(true);
    expect(canSpeak(m({ role: 'speaker', approvedAt: 'x', mutedAt: 'y' }))).toBe(false);
    expect(canSpeak(m({ role: 'speaker', approvedAt: null }))).toBe(false);
    expect(canSpeak(m({ role: 'listener', handRaisedAt: 'x' }))).toBe(false);
    expect(canSpeak(null)).toBe(false);
  });
});

describe('layoutRoom', () => {
  it('range hôte, intervenants, mains levées et auditeurs', () => {
    const list = [
      m({ id: '1', userId: HOST, role: 'host', approvedAt: 'a' }),
      m({ id: '2', userId: A, role: 'speaker', approvedAt: '2026-12-16T10:05:00Z' }),
      m({ id: '3', userId: B, role: 'speaker', approvedAt: '2026-12-16T10:01:00Z' }),
      m({ id: '4', userId: 'c', handRaisedAt: '2026-12-16T10:09:00Z', createdAt: '1' }),
      m({ id: '5', userId: 'd', handRaisedAt: '2026-12-16T10:02:00Z', createdAt: '2' }),
      m({ id: '6', userId: 'e', createdAt: '0' }),
    ];
    const l = layoutRoom(list, HOST);
    expect(l.host?.id).toBe('1');
    expect(l.speakers.map((x) => x.id)).toEqual(['3', '2']);
    expect(l.hands.map((x) => x.id)).toEqual(['5', '4']);
    expect(l.listeners.map((x) => x.id)).toEqual(['6', '4', '5']);
  });
  it('une ligne « host » d’un autre compte n’est jamais l’hôte', () => {
    const l = layoutRoom([m({ userId: A, role: 'host', approvedAt: 'a' })], HOST);
    expect(l.host).toBeNull();
    expect(l.speakers).toEqual([]);
  });
  it('hôte reconnu sans tenir compte de la casse', () => {
    expect(layoutRoom([m({ userId: HOST.toUpperCase(), role: 'host' })], HOST).host).not.toBeNull();
  });
});

describe('hostActionsFor', () => {
  it('intervenant : couper / rendre le micro, retirer', () => {
    expect(hostActionsFor(m({ role: 'speaker', approvedAt: 'x' }), HOST, 1)).toEqual(['mute', 'removeFromStage', 'removeFromRoom']);
    expect(hostActionsFor(m({ role: 'speaker', approvedAt: 'x', mutedAt: 'y' }), HOST, 1)).toEqual([
      'unmute',
      'removeFromStage',
      'removeFromRoom',
    ]);
  });
  it('main levée : accepter tant que la scène n’est pas pleine', () => {
    expect(hostActionsFor(m({ handRaisedAt: 'x' }), HOST, 0)).toEqual(['accept', 'removeFromRoom']);
    expect(hostActionsFor(m({ handRaisedAt: 'x' }), HOST, ROOM_STAGE_MAX)).toEqual(['removeFromRoom']);
    expect(hostActionsFor(m({}), HOST, 0)).toEqual(['removeFromRoom']);
  });
  it('aucune action sur l’hôte', () => {
    expect(hostActionsFor(m({ userId: HOST, role: 'host' }), HOST, 0)).toEqual([]);
  });
  it('chaque action a un libellé français', () => {
    for (const a of ['accept', 'mute', 'unmute', 'removeFromStage', 'removeFromRoom'] as const) {
      expect(typeof frValue(hostActionLabelKey(a))).toBe('string');
    }
  });
});

describe('roomErrorKey', () => {
  it('traduit les refus de la garde 024, jamais le message brut', () => {
    expect(roomErrorKey({ message: 'live_room_stage_full' })).toBe('audioRoom.stageFull');
    expect(roomErrorKey({ message: 'live_room_finished' })).toBe('live.rtc.ended');
    expect(roomErrorKey({ message: 'live_room_host_only' })).toBe('audioRoom.actionFail');
    expect(roomErrorKey(null)).toBe('audioRoom.actionFail');
    for (const k of ['audioRoom.stageFull', 'live.rtc.ended', 'audioRoom.actionFail']) {
      expect(typeof frValue(k)).toBe('string');
    }
  });
});

describe('applyHostAction', () => {
  function fakeClient() {
    const calls: { op: string; patch?: unknown; filters: [string, string][] }[] = [];
    const builder = (op: string, patch?: unknown) => {
      const entry = { op, patch, filters: [] as [string, string][] };
      calls.push(entry);
      const chain = {
        eq(col: string, val: string) {
          entry.filters.push([col, val]);
          return chain;
        },
        then(resolve: (v: { error: null }) => void) {
          resolve({ error: null });
        },
      };
      return chain;
    };
    const invoke = jest.fn().mockResolvedValue({ data: { ok: true }, error: null });
    const client = {
      from: () => ({
        update: (patch: unknown) => builder('update', patch),
        delete: () => builder('delete'),
      }),
      functions: { invoke },
    };
    (getSupabase as jest.Mock).mockReturnValue(client);
    return { calls, invoke };
  }

  it('accepter → role speaker sur la bonne ligne, puis sync_member', async () => {
    const { calls, invoke } = fakeClient();
    await applyHostAction(LIVE, A, 'accept');
    expect(calls[0]).toEqual({ op: 'update', patch: { role: 'speaker' }, filters: [['live_id', LIVE], ['user_id', A]] });
    expect(invoke).toHaveBeenCalledWith('live-token', { body: { action: 'sync_member', live_id: LIVE, user_id: A } });
  });

  it('couper puis rendre le micro, retirer de la scène, retirer du salon', async () => {
    const { calls, invoke } = fakeClient();
    await applyHostAction(LIVE, A, 'mute');
    await applyHostAction(LIVE, A, 'unmute');
    await applyHostAction(LIVE, A, 'removeFromStage');
    await applyHostAction(LIVE, A, 'removeFromRoom');
    expect(typeof (calls[0].patch as { muted_at: unknown }).muted_at).toBe('string');
    expect(calls[1].patch).toEqual({ muted_at: null });
    expect(calls[2].patch).toEqual({ role: 'listener' });
    expect(calls[3].op).toBe('delete');
    expect(invoke).toHaveBeenCalledTimes(4);
  });
});

describe('client live-token — salon vocal', () => {
  it('403 not_speaker / mic_muted → messages dédiés', () => {
    expect(mapLiveTokenFailure(403, 'not_speaker')).toBe('not_speaker');
    expect(mapLiveTokenFailure(403, 'mic_muted')).toBe('mic_muted');
    expect(mapLiveTokenFailure(403, 'not_owner')).toBe('forbidden');
    expect(typeof frValue(liveTokenErrorKey('not_speaker'))).toBe('string');
    expect(typeof frValue(liveTokenErrorKey('mic_muted'))).toBe('string');
  });
  it('accepte une réponse speaker', () => {
    expect(
      parseLiveTokenResponse({ token: 'a.b.c', url: 'wss://x.livekit.cloud', room: 'nia-live-x', role: 'speaker' }).role,
    ).toBe('speaker');
  });
});
