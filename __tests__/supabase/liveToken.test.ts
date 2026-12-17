/**
 * Logique d'attribution des jetons LiveKit (supabase/functions/live-token/core.ts).
 *
 * `live` simule la ligne lue AVEC le JWT de l'appelant : `null` = inexistante
 * ou invisible sous la RLS.
 */
import {
  HOST_ROOM_SETTINGS,
  ROOM_PREFIX,
  TOKEN_TTL_SECONDS,
  bearerToken,
  buildGrant,
  decideGrant,
  decideMemberSync,
  isDenied,
  isLivekitConfigured,
  livekitHttpUrl,
  liveKind,
  parseSyncRequest,
  parseTokenRequest,
  pickPublicApiKey,
  roomNameForLive,
  speakerState,
  type LiveRowLite,
  type RoomMemberLite,
} from '../../supabase/functions/live-token/core';

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const LIVE_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function row(over: Partial<LiveRowLite> = {}): LiveRowLite {
  return { id: LIVE_ID, user_id: OWNER, status: 'scheduled', visibility: 'public', ...over };
}

describe('parseTokenRequest', () => {
  it('accepte publisher, viewer et l’alias host', () => {
    expect(parseTokenRequest({ live_id: LIVE_ID, role: 'publisher' })).toEqual({ liveId: LIVE_ID, role: 'publisher' });
    expect(parseTokenRequest({ live_id: LIVE_ID, role: 'host' })).toEqual({ liveId: LIVE_ID, role: 'publisher' });
    expect(parseTokenRequest({ live_id: LIVE_ID, role: 'viewer' })).toEqual({ liveId: LIVE_ID, role: 'viewer' });
  });

  it('normalise l’id en minuscules', () => {
    const r = parseTokenRequest({ live_id: LIVE_ID.toUpperCase(), role: 'viewer' });
    expect(r).toEqual({ liveId: LIVE_ID, role: 'viewer' });
  });

  it.each([
    null,
    'x',
    [],
    {},
    { live_id: LIVE_ID },
    { live_id: LIVE_ID, role: 'admin' },
    { live_id: LIVE_ID, role: 'Speaker' },
    { live_id: 'not-a-uuid', role: 'viewer' },
    { live_id: `${LIVE_ID}' or 1=1`, role: 'viewer' },
    { live_id: 42, role: 'viewer' },
  ])('refuse %p → 400', (body) => {
    const r = parseTokenRequest(body);
    expect(isDenied(r)).toBe(true);
    expect(r).toEqual({ ok: false, status: 400, error: 'bad_request' });
  });
});

describe('bearerToken', () => {
  it('extrait un JWT à trois segments', () => {
    expect(bearerToken('Bearer a.b.c')).toBe('a.b.c');
    expect(bearerToken('bearer  a.b.c ')).toBe('a.b.c');
  });
  it.each([null, undefined, '', 'a.b.c', 'Bearer ', 'Bearer abc', 'Basic a.b.c', 'Bearer sb_publishable_x'])(
    'refuse %p',
    (h) => {
      expect(bearerToken(h as string | null | undefined)).toBeNull();
    },
  );
});

describe('roomNameForLive', () => {
  it('dérive la room de l’id du live', () => {
    expect(roomNameForLive(LIVE_ID)).toBe(`${ROOM_PREFIX}${LIVE_ID}`);
    expect(roomNameForLive(LIVE_ID.toUpperCase())).toBe(`nia-live-${LIVE_ID}`);
  });
  it('refuse un id invalide', () => {
    expect(() => roomNameForLive('../x')).toThrow('invalid_live_id');
  });
});

describe('decideGrant — publisher', () => {
  it('créateur, live programmé → jeton caméra + micro, 10 min', () => {
    const d = decideGrant({ userId: OWNER, role: 'publisher', liveId: LIVE_ID, live: row() });
    expect(d).toEqual({
      ok: true,
      role: 'publisher',
      room: `nia-live-${LIVE_ID}`,
      identity: OWNER,
      ttlSeconds: 600,
      grant: {
        room: `nia-live-${LIVE_ID}`,
        roomJoin: true,
        canSubscribe: true,
        canPublish: true,
        canPublishData: true,
        canPublishSources: ['camera', 'microphone'],
        canUpdateOwnMetadata: false,
      },
    });
    expect(TOKEN_TTL_SECONDS).toBe(600);
  });

  it('créateur, live déjà « live » → accepté', () => {
    const d = decideGrant({ userId: OWNER, role: 'publisher', liveId: LIVE_ID, live: row({ status: 'live' }) });
    expect(d.ok).toBe(true);
  });

  it('un autre utilisateur, même si le live est visible (public) → 403 not_owner', () => {
    const d = decideGrant({ userId: OTHER, role: 'publisher', liveId: LIVE_ID, live: row() });
    expect(d).toEqual({ ok: false, status: 403, error: 'not_owner' });
  });

  it('comparaison des UUID insensible à la casse', () => {
    const d = decideGrant({
      userId: OWNER.toUpperCase(),
      role: 'publisher',
      liveId: LIVE_ID,
      live: row(),
    });
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.identity).toBe(OWNER);
  });

  it.each(['ended', 'cancelled', 'weird'])('live « %s » → 409 live_not_active', (status) => {
    const d = decideGrant({ userId: OWNER, role: 'publisher', liveId: LIVE_ID, live: row({ status }) });
    expect(d).toEqual({ ok: false, status: 409, error: 'live_not_active' });
  });

  it.each(['held', 'removed'])('L2 : live « %s » par la modération → 403 live_held', (moderation_state) => {
    const d = decideGrant({ userId: OWNER, role: 'publisher', liveId: LIVE_ID, live: row({ moderation_state }) });
    expect(d).toEqual({ ok: false, status: 403, error: 'live_held' });
  });

  it('L2 : moderation_state absent ou visible → accepté', () => {
    expect(decideGrant({ userId: OWNER, role: 'publisher', liveId: LIVE_ID, live: row({ moderation_state: 'visible' }) }).ok).toBe(true);
    expect(decideGrant({ userId: OWNER, role: 'publisher', liveId: LIVE_ID, live: row({ moderation_state: null }) }).ok).toBe(true);
  });

  it('L2 : réglages de la room (fermeture 2 min, 60 participants max)', () => {
    expect(HOST_ROOM_SETTINGS).toEqual({ emptyTimeout: 120, departureTimeout: 120, maxParticipants: 60 });
  });

  it('non-propriétaire sur un live terminé → 403 (le rôle est vérifié avant le statut)', () => {
    const d = decideGrant({ userId: OTHER, role: 'publisher', liveId: LIVE_ID, live: row({ status: 'ended' }) });
    expect(d).toEqual({ ok: false, status: 403, error: 'not_owner' });
  });
});

describe('decideGrant — viewer', () => {
  it('live « live » visible → abonnement seul', () => {
    const d = decideGrant({ userId: OTHER, role: 'viewer', liveId: LIVE_ID, live: row({ status: 'live' }) });
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    expect(d.identity).toBe(OTHER);
    expect(d.grant).toEqual({
      room: `nia-live-${LIVE_ID}`,
      roomJoin: true,
      canSubscribe: true,
      canPublish: false,
      canPublishData: false,
      canPublishSources: [],
      canUpdateOwnMetadata: false,
    });
  });

  it('live « live » → accepté', () => {
    expect(decideGrant({ userId: OTHER, role: 'viewer', liveId: LIVE_ID, live: row({ status: 'live' }) }).ok).toBe(true);
  });

  it('ligne invisible sous la RLS (ou inexistante) → 404, sans distinguer', () => {
    expect(decideGrant({ userId: OTHER, role: 'viewer', liveId: LIVE_ID, live: null })).toEqual({
      ok: false,
      status: 404,
      error: 'not_found',
    });
    expect(decideGrant({ userId: OTHER, role: 'publisher', liveId: LIVE_ID, live: null })).toEqual({
      ok: false,
      status: 404,
      error: 'not_found',
    });
  });

  it('ligne d’un autre live renvoyée par erreur → 404', () => {
    const d = decideGrant({
      userId: OTHER,
      role: 'viewer',
      liveId: LIVE_ID,
      live: row({ id: '33333333-3333-4333-8333-333333333333' }),
    });
    expect(d).toEqual({ ok: false, status: 404, error: 'not_found' });
  });

  it.each(['ended', 'cancelled'])('live « %s » → 409', (status) => {
    const d = decideGrant({ userId: OTHER, role: 'viewer', liveId: LIVE_ID, live: row({ status }) });
    expect(d).toEqual({ ok: false, status: 409, error: 'live_not_active' });
  });

  it('L2 : live encore programmé (hôte pas encore connecté) → 409 live_not_started', () => {
    const d = decideGrant({ userId: OTHER, role: 'viewer', liveId: LIVE_ID, live: row({ status: 'scheduled' }) });
    expect(d).toEqual({ ok: false, status: 409, error: 'live_not_started' });
  });

  it('le créateur peut aussi demander un jeton spectateur', () => {
    const d = decideGrant({ userId: OWNER, role: 'viewer', liveId: LIVE_ID, live: row({ status: 'live' }) });
    expect(d.ok && d.grant.canPublish).toBe(false);
  });
});

describe('decideGrant — entrées invalides', () => {
  it('uid invalide → 401', () => {
    expect(decideGrant({ userId: '', role: 'viewer', liveId: LIVE_ID, live: row() })).toEqual({
      ok: false,
      status: 401,
      error: 'unauthorized',
    });
  });
  it('liveId invalide → 400', () => {
    expect(decideGrant({ userId: OWNER, role: 'viewer', liveId: 'x', live: row() })).toEqual({
      ok: false,
      status: 400,
      error: 'bad_request',
    });
  });
});

describe('buildGrant', () => {
  it('ne donne jamais roomAdmin, roomCreate ni roomList', () => {
    for (const role of ['publisher', 'viewer'] as const) {
      const g = buildGrant(role, 'nia-live-x') as Record<string, unknown>;
      expect(g.roomAdmin).toBeUndefined();
      expect(g.roomCreate).toBeUndefined();
      expect(g.roomList).toBeUndefined();
      expect(g.roomRecord).toBeUndefined();
    }
  });
});

describe('configuration LiveKit', () => {
  it('livekitHttpUrl', () => {
    expect(livekitHttpUrl('wss://nia.livekit.cloud')).toBe('https://nia.livekit.cloud');
    expect(livekitHttpUrl(' ws://localhost:7880 ')).toBe('http://localhost:7880');
  });
  it('isLivekitConfigured', () => {
    const secret = 'x'.repeat(40);
    expect(isLivekitConfigured({ key: 'APIxxx', secret, url: 'wss://nia.livekit.cloud' })).toBe(true);
    expect(isLivekitConfigured({ key: '', secret, url: 'wss://nia.livekit.cloud' })).toBe(false);
    expect(isLivekitConfigured({ key: 'APIxxx', secret: 'short', url: 'wss://nia.livekit.cloud' })).toBe(false);
    expect(isLivekitConfigured({ key: 'APIxxx', secret, url: 'https://nia.livekit.cloud' })).toBe(false);
    expect(isLivekitConfigured({ key: 'APIxxx', secret, url: null })).toBe(false);
  });
});

describe('pickPublicApiKey', () => {
  it('préfère SUPABASE_PUBLISHABLE_KEYS.default', () => {
    expect(
      pickPublicApiKey({
        publishableKeysJson: '{"default":"sb_publishable_srv","other":"sb_publishable_o"}',
        requestApiKey: 'sb_publishable_client',
        anonKey: 'legacy',
      }),
    ).toBe('sb_publishable_srv');
    expect(pickPublicApiKey({ publishableKeysJson: '{"mobile":"sb_publishable_m"}' })).toBe('sb_publishable_m');
  });
  it('sinon l’en-tête apikey, sinon la clé legacy', () => {
    expect(pickPublicApiKey({ publishableKeysJson: 'pas du json', requestApiKey: 'sb_publishable_c', anonKey: 'legacy' })).toBe('sb_publishable_c');
    expect(pickPublicApiKey({ requestApiKey: 'a b', anonKey: 'legacy' })).toBe('legacy');
    expect(pickPublicApiKey({ requestApiKey: '', anonKey: '' })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Salons vocaux (migration 024)
// ---------------------------------------------------------------------------
const THIRD = '33333333-3333-4333-8333-333333333333';
const NOW = '2026-12-16T10:00:00Z';

function audio(over: Partial<LiveRowLite> = {}): LiveRowLite {
  return row({ kind: 'audio', status: 'live', ...over });
}

function member(over: Partial<RoomMemberLite> = {}): RoomMemberLite {
  return { live_id: LIVE_ID, user_id: OTHER, role: 'speaker', approved_at: NOW, muted_at: null, ...over };
}

describe('liveKind', () => {
  it('audio seulement si kind = audio ; absent ou inconnu = vidéo', () => {
    expect(liveKind({ kind: 'audio' })).toBe('audio');
    expect(liveKind({ kind: 'video' })).toBe('video');
    expect(liveKind({ kind: null })).toBe('video');
    expect(liveKind({})).toBe('video');
    expect(liveKind({ kind: 'AUDIO' })).toBe('video');
    expect(liveKind(null)).toBe('video');
  });
});

describe('parseTokenRequest — speaker', () => {
  it('accepte le rôle speaker', () => {
    expect(parseTokenRequest({ live_id: LIVE_ID, role: 'speaker' })).toEqual({ liveId: LIVE_ID, role: 'speaker' });
  });
});

describe('decideGrant — hôte d’un salon vocal', () => {
  it('publisher d’un salon audio → micro seul, jamais la caméra', () => {
    const d = decideGrant({ userId: OWNER, role: 'publisher', liveId: LIVE_ID, live: audio({ status: 'scheduled' }) });
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    expect(d.grant.canPublishSources).toEqual(['microphone']);
    expect(d.grant.canPublish).toBe(true);
    expect(d.grant.canPublishData).toBe(true);
  });

  it('live vidéo sans kind (avant 024) → caméra + micro, inchangé', () => {
    const d = decideGrant({ userId: OWNER, role: 'publisher', liveId: LIVE_ID, live: row() });
    if (!d.ok) throw new Error('refusé');
    expect(d.grant.canPublishSources).toEqual(['camera', 'microphone']);
  });

  it('spectateur d’un salon audio → abonnement seul', () => {
    const d = decideGrant({ userId: OTHER, role: 'viewer', liveId: LIVE_ID, live: audio() });
    if (!d.ok) throw new Error('refusé');
    expect(d.grant.canPublish).toBe(false);
    expect(d.grant.canPublishSources).toEqual([]);
    expect(d.grant.canPublishData).toBe(false);
  });
});

describe('decideGrant — speaker', () => {
  it('intervenant accepté, micro non coupé → micro seul, pas de données', () => {
    const d = decideGrant({ userId: OTHER, role: 'speaker', liveId: LIVE_ID, live: audio(), member: member() });
    expect(d).toEqual({
      ok: true,
      role: 'speaker',
      room: `nia-live-${LIVE_ID}`,
      identity: OTHER,
      ttlSeconds: 600,
      grant: {
        room: `nia-live-${LIVE_ID}`,
        roomJoin: true,
        canSubscribe: true,
        canPublish: true,
        canPublishData: false,
        canPublishSources: ['microphone'],
        canUpdateOwnMetadata: false,
      },
    });
  });

  it('buildGrant speaker ne donne jamais la caméra, même en vidéo', () => {
    expect(buildGrant('speaker', 'r', 'video').canPublishSources).toEqual(['microphone']);
  });

  it.each<[string, Partial<RoomMemberLite> | null]>([
    ['aucune ligne', null],
    ['auditeur', { role: 'listener', approved_at: null }],
    ['main levée sans accord', { role: 'listener', approved_at: null }],
    ['speaker sans approved_at', { approved_at: null }],
    ['ligne d’un autre membre', { user_id: THIRD }],
    ['ligne d’un autre live', { live_id: '44444444-4444-4444-8444-444444444444' }],
    ['rôle host usurpé', { role: 'host' }],
  ])('%s → 403 not_speaker', (_label, over) => {
    const m = over === null ? null : member(over);
    const d = decideGrant({ userId: OTHER, role: 'speaker', liveId: LIVE_ID, live: audio(), member: m });
    expect(d).toEqual({ ok: false, status: 403, error: 'not_speaker' });
  });

  it('micro coupé par l’hôte → 403 mic_muted', () => {
    const d = decideGrant({ userId: OTHER, role: 'speaker', liveId: LIVE_ID, live: audio(), member: member({ muted_at: NOW }) });
    expect(d).toEqual({ ok: false, status: 403, error: 'mic_muted' });
  });

  it('live vidéo → 409 not_audio_room', () => {
    const d = decideGrant({ userId: OTHER, role: 'speaker', liveId: LIVE_ID, live: row({ status: 'live' }), member: member() });
    expect(d).toEqual({ ok: false, status: 409, error: 'not_audio_room' });
  });

  it('salon pas encore en direct → 409 live_not_started', () => {
    const d = decideGrant({ userId: OTHER, role: 'speaker', liveId: LIVE_ID, live: audio({ status: 'scheduled' }), member: member() });
    expect(d).toEqual({ ok: false, status: 409, error: 'live_not_started' });
  });

  it.each(['ended', 'cancelled'])('salon « %s » → 409 live_not_active', (status) => {
    const d = decideGrant({ userId: OTHER, role: 'speaker', liveId: LIVE_ID, live: audio({ status }), member: member() });
    expect(d).toEqual({ ok: false, status: 409, error: 'live_not_active' });
  });

  it('salon invisible sous la RLS → 404', () => {
    const d = decideGrant({ userId: OTHER, role: 'speaker', liveId: LIVE_ID, live: null, member: member() });
    expect(d).toEqual({ ok: false, status: 404, error: 'not_found' });
  });

  it('l’hôte passe par publisher, pas par speaker → 409 not_speaker', () => {
    const d = decideGrant({ userId: OWNER, role: 'speaker', liveId: LIVE_ID, live: audio(), member: member({ user_id: OWNER, role: 'host' }) });
    expect(d).toEqual({ ok: false, status: 409, error: 'not_speaker' });
  });

  it('speakerState : comparaison insensible à la casse', () => {
    expect(speakerState(member({ user_id: OTHER.toUpperCase(), live_id: LIVE_ID.toUpperCase() }), LIVE_ID, OTHER)).toBe('ok');
  });
});

describe('parseSyncRequest', () => {
  it('sans action → null (requête de jeton)', () => {
    expect(parseSyncRequest({ live_id: LIVE_ID, role: 'viewer' })).toBeNull();
    expect(parseSyncRequest(null)).toBeNull();
  });
  it('sync_member valide → ids en minuscules', () => {
    expect(parseSyncRequest({ action: 'sync_member', live_id: LIVE_ID.toUpperCase(), user_id: OTHER })).toEqual({
      action: 'sync_member',
      liveId: LIVE_ID,
      targetUserId: OTHER,
    });
  });
  it.each([
    { action: 'kick', live_id: LIVE_ID, user_id: OTHER },
    { action: 'sync_member', live_id: LIVE_ID },
    { action: 'sync_member', live_id: 'x', user_id: OTHER },
    { action: 'sync_member', live_id: LIVE_ID, user_id: "1' or 1=1" },
  ])('refuse %p → 400', (body) => {
    expect(parseSyncRequest(body)).toEqual({ ok: false, status: 400, error: 'bad_request' });
  });
});

describe('decideMemberSync', () => {
  const req = (target = OTHER) => ({ action: 'sync_member' as const, liveId: LIVE_ID, targetUserId: target });

  it('hôte, intervenant accepté → micro autorisé', () => {
    const d = decideMemberSync({ userId: OWNER, request: req(), live: audio(), member: member() });
    expect(d).toEqual({
      ok: true,
      op: 'update',
      room: `nia-live-${LIVE_ID}`,
      identity: OTHER,
      permission: {
        canSubscribe: true,
        canPublish: true,
        canPublishData: false,
        canPublishSources: ['microphone'],
        canUpdateMetadata: false,
      },
    });
  });

  it('hôte, micro coupé → abonnement seul', () => {
    const d = decideMemberSync({ userId: OWNER, request: req(), live: audio(), member: member({ muted_at: NOW }) });
    if (!d.ok || d.op !== 'update') throw new Error('attendu update');
    expect(d.permission.canPublish).toBe(false);
    expect(d.permission.canPublishSources).toEqual([]);
  });

  it('hôte, retiré de la scène (listener) → abonnement seul', () => {
    const d = decideMemberSync({ userId: OWNER, request: req(), live: audio(), member: member({ role: 'listener', approved_at: null }) });
    if (!d.ok || d.op !== 'update') throw new Error('attendu update');
    expect(d.permission.canPublish).toBe(false);
  });

  it('hôte, plus de ligne (retiré du salon) → déconnexion', () => {
    expect(decideMemberSync({ userId: OWNER, request: req(), live: audio(), member: null })).toEqual({
      ok: true,
      op: 'remove',
      room: `nia-live-${LIVE_ID}`,
      identity: OTHER,
    });
  });

  it('le membre lui-même (quitte la scène) → abonnement seul ; sans ligne → rien', () => {
    const d = decideMemberSync({ userId: OTHER, request: req(), live: audio(), member: member({ role: 'listener', approved_at: null }) });
    if (!d.ok || d.op !== 'update') throw new Error('attendu update');
    expect(d.permission.canPublish).toBe(false);
    expect(decideMemberSync({ userId: OTHER, request: req(), live: audio(), member: null })).toMatchObject({ ok: true, op: 'noop' });
  });

  it('un tiers ne synchronise personne → 403 not_allowed', () => {
    expect(decideMemberSync({ userId: THIRD, request: req(), live: audio(), member: member() })).toEqual({
      ok: false,
      status: 403,
      error: 'not_allowed',
    });
  });

  it('l’hôte lui-même n’est jamais ciblé → 403 not_allowed', () => {
    expect(decideMemberSync({ userId: OWNER, request: req(OWNER), live: audio(), member: null })).toEqual({
      ok: false,
      status: 403,
      error: 'not_allowed',
    });
  });

  it('live vidéo → 409 not_audio_room ; invisible → 404', () => {
    expect(decideMemberSync({ userId: OWNER, request: req(), live: row({ status: 'live' }), member: member() })).toEqual({
      ok: false,
      status: 409,
      error: 'not_audio_room',
    });
    expect(decideMemberSync({ userId: OWNER, request: req(), live: null, member: member() })).toEqual({
      ok: false,
      status: 404,
      error: 'not_found',
    });
  });

  it('salon terminé ou retenu par la modération → jamais de micro', () => {
    for (const live of [audio({ status: 'ended' }), audio({ moderation_state: 'held' })]) {
      const d = decideMemberSync({ userId: OWNER, request: req(), live, member: member() });
      if (!d.ok || d.op !== 'update') throw new Error('attendu update');
      expect(d.permission.canPublish).toBe(false);
    }
  });

  it('ligne d’un autre membre renvoyée par erreur → traitée comme absente', () => {
    expect(decideMemberSync({ userId: OWNER, request: req(), live: audio(), member: member({ user_id: THIRD }) })).toMatchObject({
      op: 'remove',
    });
  });
});
