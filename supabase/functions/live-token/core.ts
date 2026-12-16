/**
 * Logique pure de l'Edge Function live-token (sprint L1).
 *
 * Aucune API Deno, aucun import réseau : ce module est importé par index.ts
 * (Deno, Edge Function) ET par les tests Jest (__tests__/supabase/liveToken.test.ts).
 *
 * Qui obtient quoi :
 *   - publisher : uniquement le créateur de la ligne live_streams
 *     (live.user_id === uid), live « scheduled » ou « live ».
 *   - viewer    : n'importe quel utilisateur connecté qui VOIT la ligne sous
 *     la RLS (la ligne est lue avec le JWT de l'appelant, jamais en
 *     service_role), live « live » uniquement. Abonnement seul : pas de
 *     publication de pistes ni de données.
 *
 * L2 (migration 019 + Edge Function livekit-webhook) : le statut 'live' est
 * posé par le webhook quand l'hôte se connecte. Spectateur seulement si
 * `status='live'` (sinon 409 live_not_started) ; la visibilité (public,
 * abonnés, blocage, modération) reste décidée par la RLS (017/019), la ligne
 * étant lue avec le JWT de l'appelant. Publisher refusé si le live est retenu
 * par la modération (403 live_held). Exclusions (live_bans) : L4.
 *
 * Salons vocaux (migration 024, live_streams.kind = 'audio') :
 *   - publisher d'un salon audio : micro seul (jamais la caméra) ;
 *   - speaker : micro seul, uniquement si l'hôte l'a accepté dans
 *     live_room_members (role 'speaker', approved_at non nul, muted_at nul),
 *     ligne lue avec le JWT de l'appelant ; live « live » uniquement ;
 *   - viewer : abonnement seul, inchangé.
 * Action « sync_member » (hôte ou membre lui-même) : aligne les droits
 * LiveKit d'un participant déjà connecté sur live_room_members (accepter,
 * couper / rendre le micro, retirer de la scène ou du salon). Les droits
 * viennent toujours de la base, jamais de la requête.
 *
 * Journalisation : codes courts uniquement. Jamais de jeton, de JWT, d'e-mail.
 */

/** Durée de vie des jetons LiveKit : 10 minutes (connexion initiale). */
export const TOKEN_TTL_SECONDS = 600;

/**
 * Réglages de la room créée avant la connexion de l'hôte (RoomService.createRoom) :
 *   - emptyTimeout : fermée si personne ne la rejoint en 2 min ;
 *   - departureTimeout : fermée 2 min après le départ du dernier participant
 *     (room_finished → live « ended » via livekit-webhook) ;
 *   - maxParticipants : 60, pour garder de la marge sur les 100 connexions
 *     simultanées du plan gratuit LiveKit.
 * Si l'hôte part mais que des spectateurs restent, la fin automatique vient
 * de livekit-webhook (host_left_at + live_sweep_stale, même délai de 2 min).
 */
export const HOST_ROOM_SETTINGS = {
  emptyTimeout: 120,
  departureTimeout: 120,
  maxParticipants: 60,
} as const;

/** Préfixe des rooms LiveKit ; le nom complet est dérivé de l'id du live. */
export const ROOM_PREFIX = 'nia-live-';

export type LiveTokenRole = 'publisher' | 'speaker' | 'viewer';

/** Type de live (024) : absent = 'video' (lignes et projets antérieurs à 024). */
export type LiveKind = 'video' | 'audio';

export type LiveStatus = 'scheduled' | 'live' | 'ended' | 'cancelled';

/** Sous-ensemble de public.live_streams (010) lu par la fonction. */
export type LiveRowLite = {
  id: string;
  user_id: string;
  status: string;
  visibility?: string | null;
  /** 017 : visible | held | removed (absent = visible). */
  moderation_state?: string | null;
  /** 024 : video | audio (absent = video). */
  kind?: string | null;
};

/** Sous-ensemble de public.live_room_members (024), lu avec le JWT de l'appelant. */
export type RoomMemberLite = {
  live_id: string;
  user_id: string;
  role: string;
  approved_at?: string | null;
  muted_at?: string | null;
};

/** Normalise le type de live : tout ce qui n'est pas 'audio' est vidéo. */
export function liveKind(live: Pick<LiveRowLite, 'kind'> | null | undefined): LiveKind {
  return live?.kind === 'audio' ? 'audio' : 'video';
}

/** Sources publiables (chaînes du claim JWT LiveKit). */
export type PublishSource = 'camera' | 'microphone';

/** Grant vidéo LiveKit, en données pures (converti en VideoGrant dans index.ts). */
export type LiveGrant = {
  room: string;
  roomJoin: true;
  canSubscribe: true;
  canPublish: boolean;
  canPublishData: boolean;
  canPublishSources: PublishSource[];
  canUpdateOwnMetadata: false;
};

export type TokenRequest = { liveId: string; role: LiveTokenRole };

/** Requête « sync_member » : aligner les droits LiveKit d'un membre. */
export type SyncRequest = { action: 'sync_member'; liveId: string; targetUserId: string };

export type ErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'not_found'
  | 'not_owner'
  | 'live_not_active'
  | 'live_not_started'
  | 'live_held'
  | 'not_audio_room'
  | 'not_speaker'
  | 'mic_muted'
  | 'not_allowed'
  | 'not_configured'
  | 'db_error'
  | 'method_not_allowed';

export type Denied = { ok: false; status: number; error: ErrorCode };

export type Granted = {
  ok: true;
  role: LiveTokenRole;
  room: string;
  identity: string;
  ttlSeconds: number;
  grant: LiveGrant;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Statuts pour lesquels un jeton peut être délivré en L1. */
const ACTIVE_STATUSES: readonly string[] = ['scheduled', 'live'];

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** Nom de room déterministe : `nia-live-<uuid en minuscules>`. */
export function roomNameForLive(liveId: string): string {
  if (!isUuid(liveId)) throw new Error('invalid_live_id');
  return `${ROOM_PREFIX}${liveId.toLowerCase()}`;
}

function deny(status: number, error: ErrorCode): Denied {
  return { ok: false, status, error };
}

/**
 * Valide le corps JSON `{ live_id, role }`.
 * `role` accepte aussi l'alias `host` (= publisher), pour le plan d'archi.
 */
export function parseTokenRequest(body: unknown): TokenRequest | Denied {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return deny(400, 'bad_request');
  }
  const raw = body as Record<string, unknown>;
  const liveId = raw.live_id;
  const roleRaw = raw.role;
  if (!isUuid(liveId)) return deny(400, 'bad_request');
  let role: LiveTokenRole;
  if (roleRaw === 'publisher' || roleRaw === 'host') role = 'publisher';
  else if (roleRaw === 'speaker') role = 'speaker';
  else if (roleRaw === 'viewer') role = 'viewer';
  else return deny(400, 'bad_request');
  return { liveId: liveId.toLowerCase(), role };
}

/**
 * Valide `{ action: "sync_member", live_id, user_id }`. Renvoie null si le
 * corps ne demande pas d'action (requête de jeton classique).
 */
export function parseSyncRequest(body: unknown): SyncRequest | Denied | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null;
  const raw = body as Record<string, unknown>;
  if (raw.action === undefined) return null;
  if (raw.action !== 'sync_member') return deny(400, 'bad_request');
  if (!isUuid(raw.live_id) || !isUuid(raw.user_id)) return deny(400, 'bad_request');
  return {
    action: 'sync_member',
    liveId: raw.live_id.toLowerCase(),
    targetUserId: raw.user_id.toLowerCase(),
  };
}

export function isDenied(value: unknown): value is Denied {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as { ok?: unknown }).ok === false
  );
}

/** Extrait le JWT d'un en-tête `Authorization: Bearer <jwt>`. */
export function bearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!m) return null;
  const token = m[1];
  // Un JWT a trois segments ; on refuse tout le reste avant d'appeler Auth.
  if (token.split('.').length !== 3) return null;
  return token;
}

export function buildGrant(role: LiveTokenRole, room: string, kind: LiveKind = 'video'): LiveGrant {
  if (role === 'publisher') {
    return {
      room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      // Réservé aux événements de l'hôte (L3/L4 : chat, masquage).
      canPublishData: true,
      // Salon vocal : micro seul, même pour l'hôte.
      canPublishSources: kind === 'audio' ? ['microphone'] : ['camera', 'microphone'],
      canUpdateOwnMetadata: false,
    };
  }
  if (role === 'speaker') {
    return {
      room,
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishData: false,
      canPublishSources: ['microphone'],
      canUpdateOwnMetadata: false,
    };
  }
  return {
    room,
    roomJoin: true,
    canSubscribe: true,
    canPublish: false,
    canPublishData: false,
    canPublishSources: [],
    canUpdateOwnMetadata: false,
  };
}

/**
 * Décision d'accès.
 *
 * `live` est la ligne lue AVEC LE JWT DE L'APPELANT : `null` signifie
 * « inexistante OU invisible sous la RLS ». On ne distingue pas les deux
 * (404 dans les deux cas), pour ne pas révéler l'existence d'un live privé.
 */
export function decideGrant(input: {
  userId: string;
  role: LiveTokenRole;
  liveId: string;
  live: LiveRowLite | null;
  /** Ligne live_room_members de l'appelant (rôle speaker uniquement). */
  member?: RoomMemberLite | null;
}): Granted | Denied {
  const { userId, role, liveId, live, member } = input;
  if (!isUuid(userId)) return deny(401, 'unauthorized');
  if (!isUuid(liveId)) return deny(400, 'bad_request');
  if (!live || typeof live.id !== 'string' || live.id.toLowerCase() !== liveId.toLowerCase()) {
    return deny(404, 'not_found');
  }

  const isOwner =
    typeof live.user_id === 'string' && live.user_id.toLowerCase() === userId.toLowerCase();

  if (role === 'publisher' && !isOwner) return deny(403, 'not_owner');
  if (!ACTIVE_STATUSES.includes(live.status)) return deny(409, 'live_not_active');
  // L2 : un live retenu par la modération (filtre de mots 018, signalements
  // 017) n'est pas diffusé ; les autres ne le voient pas de toute façon.
  if (role === 'publisher' && (live.moderation_state ?? 'visible') !== 'visible') {
    return deny(403, 'live_held');
  }
  // L2 : spectateur seulement quand l'hôte est réellement en direct
  // (status 'live', posé par livekit-webhook).
  if (role === 'viewer' && live.status !== 'live') return deny(409, 'live_not_started');

  const kind = liveKind(live);
  if (role === 'speaker') {
    // L'hôte se connecte toujours en publisher ; un intervenant ne parle
    // que dans un salon vocal en direct, après l'accord de l'hôte.
    if (isOwner) return deny(409, 'not_speaker');
    if (kind !== 'audio') return deny(409, 'not_audio_room');
    if (live.status !== 'live') return deny(409, 'live_not_started');
    const speaker = speakerState(member, liveId, userId);
    if (speaker !== 'ok') return deny(403, speaker);
  }

  const room = roomNameForLive(liveId);
  return {
    ok: true,
    role,
    room,
    identity: userId.toLowerCase(),
    ttlSeconds: TOKEN_TTL_SECONDS,
    grant: buildGrant(role, room, kind),
  };
}

/** État « micro » d'un membre : accepté et non coupé, sinon la raison du refus. */
export function speakerState(
  member: RoomMemberLite | null | undefined,
  liveId: string,
  userId: string,
): 'ok' | 'not_speaker' | 'mic_muted' {
  if (
    !member ||
    typeof member.live_id !== 'string' ||
    typeof member.user_id !== 'string' ||
    member.live_id.toLowerCase() !== liveId.toLowerCase() ||
    member.user_id.toLowerCase() !== userId.toLowerCase() ||
    member.role !== 'speaker' ||
    !member.approved_at
  ) {
    return 'not_speaker';
  }
  if (member.muted_at) return 'mic_muted';
  return 'ok';
}

/** Droits LiveKit (UpdateParticipant) d'un participant déjà connecté. */
export type ParticipantPermission = {
  canSubscribe: true;
  canPublish: boolean;
  canPublishData: false;
  canPublishSources: PublishSource[];
  canUpdateMetadata: false;
};

export type SyncDecision =
  | { ok: true; op: 'update'; room: string; identity: string; permission: ParticipantPermission }
  | { ok: true; op: 'remove'; room: string; identity: string }
  | { ok: true; op: 'noop'; room: string; identity: string };

/**
 * Décision « sync_member ».
 *
 * `live` et `member` sont lus AVEC LE JWT DE L'APPELANT. Seuls l'hôte (créateur
 * du live) et le membre lui-même peuvent demander la synchronisation ; le
 * résultat dépend uniquement de la ligne en base :
 *   - speaker accepté, micro non coupé → micro autorisé ;
 *   - auditeur, ou micro coupé → abonnement seul ;
 *   - plus de ligne (retiré du salon) : l'hôte le déconnecte ; le membre
 *     lui-même (il a quitté) → rien à faire.
 * L'hôte lui-même n'est jamais modifié (`not_allowed`).
 */
export function decideMemberSync(input: {
  userId: string;
  request: SyncRequest;
  live: LiveRowLite | null;
  member: RoomMemberLite | null;
}): SyncDecision | Denied {
  const { userId, request, live, member } = input;
  if (!isUuid(userId)) return deny(401, 'unauthorized');
  if (!isUuid(request.liveId) || !isUuid(request.targetUserId)) return deny(400, 'bad_request');
  if (!live || typeof live.id !== 'string' || live.id.toLowerCase() !== request.liveId) {
    return deny(404, 'not_found');
  }
  const caller = userId.toLowerCase();
  const owner = typeof live.user_id === 'string' ? live.user_id.toLowerCase() : '';
  const target = request.targetUserId;
  const callerIsHost = caller === owner;
  if (!callerIsHost && caller !== target) return deny(403, 'not_allowed');
  if (target === owner) return deny(403, 'not_allowed');
  if (liveKind(live) !== 'audio') return deny(409, 'not_audio_room');

  const room = roomNameForLive(request.liveId);
  const memberOk =
    !!member &&
    typeof member.live_id === 'string' &&
    typeof member.user_id === 'string' &&
    member.live_id.toLowerCase() === request.liveId &&
    member.user_id.toLowerCase() === target;
  if (!memberOk) {
    return callerIsHost
      ? { ok: true, op: 'remove', room, identity: target }
      : { ok: true, op: 'noop', room, identity: target };
  }
  const canSpeak =
    live.status === 'live' &&
    (live.moderation_state ?? 'visible') === 'visible' &&
    speakerState(member, request.liveId, target) === 'ok';
  return {
    ok: true,
    op: 'update',
    room,
    identity: target,
    permission: {
      canSubscribe: true,
      canPublish: canSpeak,
      canPublishData: false,
      canPublishSources: canSpeak ? ['microphone'] : [],
      canUpdateMetadata: false,
    },
  };
}

/** Convertit l'URL LiveKit (wss://…) en URL HTTP pour l'API serveur. */
export function livekitHttpUrl(wsUrl: string): string {
  return wsUrl.trim().replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
}

/** Vérifie la configuration LiveKit sans jamais renvoyer les valeurs. */
export function isLivekitConfigured(env: {
  key?: string | null;
  secret?: string | null;
  url?: string | null;
}): boolean {
  const key = (env.key ?? '').trim();
  const secret = (env.secret ?? '').trim();
  const url = (env.url ?? '').trim();
  return key.length > 0 && secret.length >= 32 && /^wss?:\/\/[^\s/]+/i.test(url);
}

/**
 * Clé publique à utiliser pour les appels « en tant qu'utilisateur ».
 * Ordre : SUPABASE_PUBLISHABLE_KEYS (JSON `{ "default": "sb_publishable_…" }`,
 * injecté par Supabase, fonctionne même si les clés legacy sont désactivées),
 * puis l'en-tête `apikey` envoyé par l'app (supabase-js), puis
 * SUPABASE_ANON_KEY (legacy). La clé ne donne aucun droit : c'est le JWT de
 * l'utilisateur, transmis à côté, qui porte l'identité et la RLS.
 */
export function pickPublicApiKey(input: {
  publishableKeysJson?: string | null;
  requestApiKey?: string | null;
  anonKey?: string | null;
}): string | null {
  const raw = (input.publishableKeysJson ?? '').trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const map = parsed as Record<string, unknown>;
        const preferred = typeof map.default === 'string' ? map.default : null;
        const first = Object.values(map).find((v) => typeof v === 'string' && v.trim()) as
          | string
          | undefined;
        const key = (preferred ?? first ?? '').trim();
        if (key) return key;
      }
    } catch {
      // JSON invalide : on passe aux solutions suivantes
    }
  }
  const header = (input.requestApiKey ?? '').trim();
  if (header && header.length <= 512 && !/\s/.test(header)) return header;
  const anon = (input.anonKey ?? '').trim();
  return anon || null;
}
