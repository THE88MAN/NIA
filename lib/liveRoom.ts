/**
 * Salons vocaux (migration 024, table live_room_members) — membres, main
 * levée, décisions de l'hôte.
 *
 * La base fait foi : chaque écriture passe par la RLS et la garde de 024
 * (personne ne se promeut lui-même ; seul l'hôte accepte, coupe le micro ou
 * retire). Après une décision, l'app demande à live-token (`sync_member`)
 * d'aligner les droits LiveKit du participant connecté sur la base.
 * Pas de Realtime : l'écran relit les membres périodiquement.
 */
import { getSupabase } from '@/lib/supabase';

export type RoomRole = 'host' | 'speaker' | 'listener';

export type RoomMember = {
  id: string;
  liveId: string;
  userId: string;
  role: RoomRole;
  handRaisedAt: string | null;
  approvedAt: string | null;
  mutedAt: string | null;
  createdAt: string;
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
};

/** Intervenants au plus (hors hôte), comme la garde de 024. */
export const ROOM_STAGE_MAX = 8;

/** Relecture des membres pendant le salon (REST, pas de Realtime). */
export const ROOM_POLL_MS = 4_000;

export const ROOM_MEMBER_SELECT =
  'id, live_id, user_id, role, hand_raised_at, approved_at, muted_at, created_at, profiles!live_room_members_user_id_fkey(username, display_name, avatar_url)';

type MemberRowLike = {
  id?: unknown;
  live_id?: unknown;
  user_id?: unknown;
  role?: unknown;
  hand_raised_at?: unknown;
  approved_at?: unknown;
  muted_at?: unknown;
  created_at?: unknown;
  profiles?: { username?: unknown; display_name?: unknown; avatar_url?: unknown } | null;
};

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/** Ligne PostgREST → membre ; null si la ligne est inexploitable. */
export function mapMemberRow(row: unknown): RoomMember | null {
  if (!row || typeof row !== 'object') return null;
  const r = row as MemberRowLike;
  const id = str(r.id);
  const liveId = str(r.live_id);
  const userId = str(r.user_id);
  if (!id || !liveId || !userId) return null;
  const role: RoomRole = r.role === 'host' || r.role === 'speaker' ? r.role : 'listener';
  const username = str(r.profiles?.username);
  return {
    id,
    liveId,
    userId,
    role,
    handRaisedAt: role === 'listener' ? str(r.hand_raised_at) : null,
    approvedAt: str(r.approved_at),
    mutedAt: str(r.muted_at),
    createdAt: str(r.created_at) ?? '',
    handle: `@${username ?? 'membre'}`,
    displayName: str(r.profiles?.display_name),
    avatarUrl: str(r.profiles?.avatar_url),
  };
}

/** Le membre peut-il parler (accepté par l'hôte, micro non coupé) ? */
export function canSpeak(m: RoomMember | null | undefined): boolean {
  if (!m) return false;
  if (m.role === 'host') return true;
  return m.role === 'speaker' && !!m.approvedAt && !m.mutedAt;
}

export type RoomLayout = {
  host: RoomMember | null;
  /** Intervenants, dans l'ordre d'arrivée sur scène. */
  speakers: RoomMember[];
  /** Mains levées, la plus ancienne d'abord. */
  hands: RoomMember[];
  /** Auditeurs (mains levées comprises), dans l'ordre d'arrivée. */
  listeners: RoomMember[];
};

/**
 * Range les membres. L'hôte est le créateur du live (`hostId`), même si sa
 * ligne n'est pas encore lue ; une ligne « host » d'un autre compte est
 * ignorée (défense en profondeur).
 */
export function layoutRoom(members: readonly RoomMember[], hostId: string): RoomLayout {
  const hostKey = hostId.toLowerCase();
  let host: RoomMember | null = null;
  const speakers: RoomMember[] = [];
  const listeners: RoomMember[] = [];
  for (const m of members) {
    const isHost = m.userId.toLowerCase() === hostKey;
    if (isHost) {
      host = m;
      continue;
    }
    if (m.role === 'speaker') speakers.push(m);
    else if (m.role === 'listener') listeners.push(m);
  }
  const by = (k: 'approvedAt' | 'handRaisedAt' | 'createdAt') => (a: RoomMember, b: RoomMember) =>
    (a[k] ?? '').localeCompare(b[k] ?? '');
  speakers.sort(by('approvedAt'));
  listeners.sort(by('createdAt'));
  const hands = listeners.filter((m) => !!m.handRaisedAt).sort(by('handRaisedAt'));
  return { host, speakers, hands, listeners };
}

export type HostAction = 'accept' | 'mute' | 'unmute' | 'removeFromStage' | 'removeFromRoom';

/** Actions proposées à l'hôte pour un membre (aucune sur lui-même). */
export function hostActionsFor(m: RoomMember, hostId: string, stageCount: number): HostAction[] {
  if (m.userId.toLowerCase() === hostId.toLowerCase() || m.role === 'host') return [];
  if (m.role === 'speaker') {
    return [m.mutedAt ? 'unmute' : 'mute', 'removeFromStage', 'removeFromRoom'];
  }
  const actions: HostAction[] = [];
  if (m.handRaisedAt && stageCount < ROOM_STAGE_MAX) actions.push('accept');
  actions.push('removeFromRoom');
  return actions;
}

/** Clé i18n d'une action de l'hôte. */
export function hostActionLabelKey(a: HostAction): string {
  switch (a) {
    case 'accept':
      return 'audioRoom.accept';
    case 'mute':
      return 'audioRoom.muteMic';
    case 'unmute':
      return 'audioRoom.unmuteMic';
    case 'removeFromStage':
      return 'audioRoom.removeFromStage';
    default:
      return 'audioRoom.removeFromRoom';
  }
}

/** Erreur de la garde 024 → clé i18n affichable (jamais le message brut). */
export function roomErrorKey(err: unknown): string {
  const msg = typeof (err as { message?: unknown } | null)?.message === 'string'
    ? (err as { message: string }).message
    : '';
  if (msg.includes('live_room_stage_full')) return 'audioRoom.stageFull';
  if (msg.includes('live_room_finished')) return 'live.rtc.ended';
  return 'audioRoom.actionFail';
}

export class RoomError extends Error {
  readonly key: string;
  constructor(key: string) {
    super(key);
    this.name = 'RoomError';
    this.key = key;
  }
}

function client() {
  const sb = getSupabase();
  if (!sb) throw new RoomError('live.rtc.errNotConfigured');
  return sb;
}

function fail(error: unknown): never {
  throw new RoomError(roomErrorKey(error));
}

/** Membres d'un salon (RLS : salons visibles seulement). */
export async function fetchRoomMembers(liveId: string): Promise<RoomMember[]> {
  const sb = client();
  const { data, error } = await sb
    .from('live_room_members')
    .select(ROOM_MEMBER_SELECT)
    .eq('live_id', liveId)
    .order('created_at', { ascending: true })
    .limit(500);
  if (error) fail(error);
  return ((data ?? []) as unknown[]).map(mapMemberRow).filter((m): m is RoomMember => !!m);
}

/** Entrer dans le salon (rôle forcé par le serveur : host ou listener). */
export async function joinRoom(liveId: string, userId: string): Promise<void> {
  const sb = client();
  const { error } = await sb
    .from('live_room_members')
    .upsert({ live_id: liveId, user_id: userId } as never, {
      onConflict: 'live_id,user_id',
      ignoreDuplicates: true,
    });
  if (error) fail(error);
}

async function updateMember(
  liveId: string,
  userId: string,
  patch: Record<string, string | null>,
): Promise<void> {
  const sb = client();
  const { error } = await sb
    .from('live_room_members')
    .update(patch as never)
    .eq('live_id', liveId)
    .eq('user_id', userId);
  if (error) fail(error);
}

/** Lever / baisser sa main (l'heure est posée par le serveur). */
export function setHandRaised(liveId: string, userId: string, raised: boolean): Promise<void> {
  return updateMember(liveId, userId, { hand_raised_at: raised ? new Date().toISOString() : null });
}

/** Aligne les droits LiveKit d'un membre sur la base (live-token, sync_member). */
export async function syncMember(liveId: string, userId: string): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb.functions.invoke('live-token', {
      body: { action: 'sync_member', live_id: liveId, user_id: userId },
    });
    return !error;
  } catch {
    return false;
  }
}

/** L'intervenant quitte la scène et redevient auditeur. */
export async function leaveStage(liveId: string, userId: string): Promise<void> {
  await updateMember(liveId, userId, { role: 'listener' });
  await syncMember(liveId, userId);
}

/** Quitter le salon (sa ligne disparaît ; l'hôte garde la sienne). */
export async function leaveRoomMembership(liveId: string, userId: string): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  await sb.from('live_room_members').delete().eq('live_id', liveId).eq('user_id', userId).neq('role', 'host');
}

/** Décision de l'hôte, puis synchronisation des droits LiveKit du membre. */
export async function applyHostAction(liveId: string, targetUserId: string, action: HostAction): Promise<void> {
  switch (action) {
    case 'accept':
      await updateMember(liveId, targetUserId, { role: 'speaker' });
      break;
    case 'mute':
      await updateMember(liveId, targetUserId, { muted_at: new Date().toISOString() });
      break;
    case 'unmute':
      await updateMember(liveId, targetUserId, { muted_at: null });
      break;
    case 'removeFromStage':
      await updateMember(liveId, targetUserId, { role: 'listener' });
      break;
    case 'removeFromRoom': {
      const sb = client();
      const { error } = await sb
        .from('live_room_members')
        .delete()
        .eq('live_id', liveId)
        .eq('user_id', targetUserId);
      if (error) fail(error);
      break;
    }
  }
  await syncMember(liveId, targetUserId);
}
