/**
 * Salon vocal (migration 024) — audio seul, LiveKit. NATIF UNIQUEMENT.
 *
 * - Hôte : « Passer en direct » → jeton publisher (micro seul pour un salon
 *   audio) ; voit les demandes de parole, accepte, coupe / rend le micro,
 *   retire de la scène ou du salon ; « Terminer le salon ».
 * - Auditeur : « Écouter le salon » → jeton viewer (abonnement seul) ;
 *   « Demander à prendre la parole ». Une fois accepté, son micro s'ouvre
 *   (droits LiveKit mis à jour par live-token sync_member ; à défaut,
 *   reconnexion avec un jeton speaker). L'intervenant coupe son micro ou
 *   quitte la scène.
 * La base (live_room_members, RLS + garde 024) fait foi ; l'écran la relit
 * toutes les 4 s. Fin automatique : comme la vidéo (livekit-webhook, hôte
 * parti plus de 2 min). Couleurs : palette média sombre, lisible dans tous
 * les thèmes d'Apparence.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  DisconnectReason,
  Room,
  RoomEvent,
  type Participant,
  type RemoteParticipant,
} from 'livekit-client';
import { OnAirBadge, RoundIconButton } from '@/components/live/LiveStageParts';
import type { LiveAudioRoomProps } from '@/components/live/types';
import { useI18n } from '@/context/I18nContext';
import { useColors } from '@/context/ThemeContext';
import { mediaPalette } from '@/constants/themes';
import { Fonts, Radii, Spacing } from '@/constants/theme';
import { endStream, fetchLiveStreamById } from '@/lib/live';
import { hostGoneTooLong } from '@/lib/liveGo';
import {
  ROOM_POLL_MS,
  RoomError,
  applyHostAction,
  canSpeak,
  fetchRoomMembers,
  hostActionLabelKey,
  hostActionsFor,
  joinRoom,
  layoutRoom,
  leaveRoomMembership,
  leaveStage,
  setHandRaised,
  type HostAction,
  type RoomMember,
} from '@/lib/liveRoom';
import { LiveTokenError, fetchLiveToken, liveTokenErrorKey, type LiveTokenRole } from '@/lib/liveToken';
import {
  AUDIO_ROOM_OPTIONS,
  ensureLiveKitGlobals,
  requestMic,
  startHostAudio,
  startViewerAudio,
  stopLiveAudio,
} from '@/lib/liveRtcNative';

type Phase = 'idle' | 'joining' | 'waiting' | 'connected' | 'ended' | 'removed' | 'error';

const WAIT_POLL_MS = 10_000;
const KEEP_AWAKE_TAG = 'nia-live-audio';

function Avatar({
  member,
  size,
  ring,
  bg,
  fg,
}: {
  member: Pick<RoomMember, 'avatarUrl' | 'handle'> | null;
  size: number;
  ring?: string;
  bg: string;
  fg: string;
}) {
  const initial = (member?.handle ?? '@').replace(/^@/, '').charAt(0).toUpperCase() || '·';
  const frame = {
    width: size + 8,
    height: size + 8,
    borderRadius: (size + 8) / 2,
    borderWidth: 3,
    borderColor: ring ?? 'transparent',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  };
  return (
    <View style={frame}>
      {member?.avatarUrl ? (
        <Image source={{ uri: member.avatarUrl }} style={{ width: size, height: size, borderRadius: size / 2 }} />
      ) : (
        <View
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: bg,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: fg, fontFamily: Fonts.bold, fontSize: size * 0.4 }}>{initial}</Text>
        </View>
      )}
    </View>
  );
}

export function LiveAudioRoom({ live, userId, isHost, onClose, onEnded, onReport }: LiveAudioRoomProps) {
  const { t } = useI18n();
  const pal = mediaPalette(useColors());
  const insets = useSafeAreaInsets();

  const [phase, setPhase] = useState<Phase>(
    live.status === 'ended' || live.status === 'cancelled' ? 'ended' : 'idle',
  );
  const [errorKey, setErrorKey] = useState('live.rtc.errServer');
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [speaking, setSpeaking] = useState<Set<string>>(new Set());
  const [micLive, setMicLive] = useState<Set<string>>(new Set());
  const [reconnecting, setReconnecting] = useState(false);
  const [micWanted, setMicWanted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [hostAwaySince, setHostAwaySince] = useState<number | null>(null);
  const [tokenRole, setTokenRole] = useState<LiveTokenRole | null>(null);

  const mountedRef = useRef(true);
  const roomRef = useRef<Room | null>(null);
  const seenSelfRef = useRef(false);
  const upgradingRef = useRef(false);
  const connectRef = useRef<((role: LiveTokenRole) => Promise<boolean>) | null>(null);
  /** Incrémenté quand LiveKit change nos droits (micro accordé / retiré). */
  const [permTick, setPermTick] = useState(0);
  const hostId = live.userId.toLowerCase();
  const me = userId.toLowerCase();

  const layout = useMemo(() => layoutRoom(members, live.userId), [members, live.userId]);
  const self = useMemo(() => members.find((m) => m.userId.toLowerCase() === me) ?? null, [members, me]);
  const selfCanSpeak = isHost || canSpeak(self);

  const disconnect = useCallback(async () => {
    const room = roomRef.current;
    roomRef.current = null;
    if (room) {
      room.removeAllListeners();
      try {
        await room.disconnect(true);
      } catch {
        // déjà fermée
      }
    }
    await stopLiveAudio();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      deactivateKeepAwake(KEEP_AWAKE_TAG);
      void disconnect();
    };
  }, [disconnect]);

  useEffect(() => {
    if (phase === 'connected') void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => undefined);
    else deactivateKeepAwake(KEEP_AWAKE_TAG);
  }, [phase]);

  const loadMembers = useCallback(async () => {
    try {
      const list = await fetchRoomMembers(live.id);
      if (!mountedRef.current) return;
      setMembers(list);
      const mine = list.some((m) => m.userId.toLowerCase() === me);
      if (mine) seenSelfRef.current = true;
      else if (!isHost && seenSelfRef.current && roomRef.current) {
        // Retiré du salon par l'hôte (la déconnexion LiveKit suit).
        seenSelfRef.current = false;
        await disconnect();
        if (mountedRef.current) setPhase('removed');
      }
    } catch {
      // réseau : on réessaiera au prochain tour
    }
  }, [disconnect, isHost, live.id, me]);

  const refreshRoom = useCallback(
    (room: Room) => {
      if (!mountedRef.current || roomRef.current !== room) return;
      const micOn = new Set<string>();
      let hostHere = false;
      room.remoteParticipants.forEach((p: RemoteParticipant) => {
        const id = p.identity.toLowerCase();
        if (id === hostId) hostHere = true;
        if (p.isMicrophoneEnabled) micOn.add(id);
      });
      if (room.localParticipant.isMicrophoneEnabled) micOn.add(me);
      setMicLive(micOn);
      if (!isHost) setHostAwaySince((prev) => (hostHere ? null : prev ?? Date.now()));
    },
    [hostId, isHost, me],
  );

  const checkEnded = useCallback(async () => {
    try {
      const fresh = await fetchLiveStreamById(live.id);
      if (!mountedRef.current) return;
      if (!fresh || fresh.status === 'ended' || fresh.status === 'cancelled') {
        await disconnect();
        if (mountedRef.current) setPhase('ended');
      }
    } catch {
      // réseau : on reste dans le salon
    }
  }, [disconnect, live.id]);

  /** Connexion LiveKit avec le rôle demandé ; true si connecté. */
  const connect = useCallback(
    async (role: LiveTokenRole): Promise<boolean> => {
      let creds: { token: string; url: string };
      try {
        creds = await fetchLiveToken(live.id, role);
      } catch (e) {
        if (!mountedRef.current) return false;
        if (e instanceof LiveTokenError && e.code === 'not_active') {
          setPhase('ended');
          return false;
        }
        if (e instanceof LiveTokenError && e.code === 'not_started' && !isHost) {
          setPhase('waiting');
          return false;
        }
        // Accord retiré entre-temps : on reste auditeur.
        if (role === 'speaker' && e instanceof LiveTokenError && (e.code === 'not_speaker' || e.code === 'mic_muted')) {
          return connectRef.current ? connectRef.current('viewer') : false;
        }
        setErrorKey(e instanceof LiveTokenError ? liveTokenErrorKey(e.code) : 'live.rtc.errServer');
        setPhase('error');
        return false;
      }

      const room = new Room(AUDIO_ROOM_OPTIONS);
      roomRef.current = room;
      const onChange = () => refreshRoom(room);
      room
        .on(RoomEvent.ParticipantConnected, () => {
          onChange();
          void loadMembers();
        })
        .on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => {
          onChange();
          void loadMembers();
          if (!isHost && p.identity.toLowerCase() === hostId) void checkEnded();
        })
        .on(RoomEvent.TrackPublished, onChange)
        .on(RoomEvent.TrackUnpublished, onChange)
        .on(RoomEvent.TrackMuted, onChange)
        .on(RoomEvent.TrackUnmuted, onChange)
        .on(RoomEvent.LocalTrackPublished, onChange)
        .on(RoomEvent.LocalTrackUnpublished, onChange)
        .on(RoomEvent.ParticipantPermissionsChanged, () => {
          if (!mountedRef.current || roomRef.current !== room) return;
          onChange();
          setPermTick((n) => n + 1);
          void loadMembers();
        })
        .on(RoomEvent.ActiveSpeakersChanged, (list: Participant[]) => {
          if (!mountedRef.current || roomRef.current !== room) return;
          setSpeaking(new Set(list.map((p) => p.identity.toLowerCase())));
        })
        .on(RoomEvent.Reconnecting, () => mountedRef.current && setReconnecting(true))
        .on(RoomEvent.Reconnected, () => {
          if (!mountedRef.current) return;
          setReconnecting(false);
          onChange();
        })
        .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
          if (!mountedRef.current || roomRef.current !== room) return;
          roomRef.current = null;
          void stopLiveAudio();
          if (reason === DisconnectReason.ROOM_DELETED) setPhase('ended');
          else if (reason === DisconnectReason.PARTICIPANT_REMOVED) setPhase('removed');
          else {
            setErrorKey('live.rtc.errDisconnected');
            setPhase('error');
          }
        });

      try {
        if (role === 'viewer') await startViewerAudio();
        else await startHostAudio();
        await room.connect(creds.url, creds.token, { autoSubscribe: true });
        if (!mountedRef.current) return false;
        setTokenRole(role);
        if (role !== 'viewer') {
          await room.localParticipant.setMicrophoneEnabled(true).catch(() => undefined);
        }
        setPhase('connected');
        onChange();
        return true;
      } catch {
        if (!mountedRef.current) return false;
        await disconnect();
        setErrorKey('live.rtc.errConnect');
        setPhase('error');
        return false;
      }
    },
    [checkEnded, disconnect, hostId, isHost, live.id, loadMembers, refreshRoom],
  );
  connectRef.current = connect;

  const join = useCallback(async () => {
    setPhase('joining');
    setReconnecting(false);
    try {
      ensureLiveKitGlobals();
    } catch {
      setErrorKey('live.rtc.errConnect');
      setPhase('error');
      return;
    }
    if (isHost && !(await requestMic())) {
      setErrorKey('audioRoom.micDenied');
      setPhase('error');
      return;
    }
    try {
      await joinRoom(live.id, userId);
    } catch (e) {
      if (!mountedRef.current) return;
      const key = e instanceof RoomError ? e.key : 'audioRoom.actionFail';
      if (key === 'live.rtc.ended') {
        setPhase('ended');
        return;
      }
      setErrorKey(key);
      setPhase('error');
      return;
    }
    const list = await fetchRoomMembers(live.id).catch(() => [] as RoomMember[]);
    if (!mountedRef.current) return;
    setMembers(list);
    const mine = list.find((m) => m.userId.toLowerCase() === me) ?? null;
    if (mine) seenSelfRef.current = true;
    await connect(isHost ? 'publisher' : canSpeak(mine) ? 'speaker' : 'viewer');
  }, [connect, isHost, live.id, me, userId]);

  // Salon pas encore commencé : on revérifie, puis on entre seul.
  useEffect(() => {
    if (phase !== 'waiting') return undefined;
    const id = setInterval(() => {
      void (async () => {
        try {
          const fresh = await fetchLiveStreamById(live.id);
          if (!mountedRef.current) return;
          if (!fresh || fresh.status === 'ended' || fresh.status === 'cancelled') setPhase('ended');
          else if (fresh.status === 'live') void join();
        } catch {
          // réseau
        }
      })();
    }, WAIT_POLL_MS);
    return () => clearInterval(id);
  }, [join, live.id, phase]);

  // Membres relus pendant le salon.
  useEffect(() => {
    if (phase !== 'connected') return undefined;
    const id = setInterval(() => void loadMembers(), ROOM_POLL_MS);
    return () => clearInterval(id);
  }, [loadMembers, phase]);

  // Hôte parti trop longtemps : le serveur termine le salon ; on quitte.
  useEffect(() => {
    if (isHost || phase !== 'connected' || hostAwaySince === null) return undefined;
    const id = setInterval(() => {
      if (!hostGoneTooLong(hostAwaySince, Date.now())) return;
      void (async () => {
        await checkEnded();
        if (!mountedRef.current) return;
        await disconnect();
        if (mountedRef.current) setPhase('ended');
      })();
    }, 5_000);
    return () => clearInterval(id);
  }, [checkEnded, disconnect, hostAwaySince, isHost, phase]);

  // Micro de l'auditeur accepté / de l'intervenant coupé : suit la base.
  useEffect(() => {
    if (isHost || phase !== 'connected') return;
    const room = roomRef.current;
    if (!room) return;
    const local = room.localParticipant;
    if (!selfCanSpeak) {
      if (local.isMicrophoneEnabled) void local.setMicrophoneEnabled(false).catch(() => undefined);
      return;
    }
    // Droits réels de la connexion (mis à jour par live-token sync_member).
    const allowed = local.permissions ? local.permissions.canPublish === true : tokenRole === 'speaker';
    if (allowed) {
      if (local.isMicrophoneEnabled !== micWanted) {
        void (async () => {
          if (micWanted && !(await requestMic())) {
            Alert.alert(t('audioRoom.youAreSpeaker'), t('audioRoom.micDenied'));
            setMicWanted(false);
            return;
          }
          await local.setMicrophoneEnabled(micWanted).catch(() => undefined);
          refreshRoom(room);
        })();
      }
      return;
    }
    // Droits LiveKit pas encore mis à jour : reconnexion avec un jeton speaker.
    if (upgradingRef.current) return;
    upgradingRef.current = true;
    void (async () => {
      if (!(await requestMic())) {
        Alert.alert(t('audioRoom.youAreSpeaker'), t('audioRoom.micDenied'));
        upgradingRef.current = false;
        return;
      }
      await disconnect();
      if (mountedRef.current) await connect('speaker');
      upgradingRef.current = false;
    })();
  }, [connect, disconnect, isHost, micWanted, permTick, phase, refreshRoom, selfCanSpeak, t, tokenRole]);

  const toggleMyMic = useCallback(async () => {
    const room = roomRef.current;
    if (!room) return;
    const next = !room.localParticipant.isMicrophoneEnabled;
    setMicWanted(next);
    if (isHost) {
      await room.localParticipant.setMicrophoneEnabled(next).catch(() => undefined);
      refreshRoom(room);
    }
  }, [isHost, refreshRoom]);

  const run = useCallback(
    async (fn: () => Promise<void>) => {
      if (busy) return;
      setBusy(true);
      try {
        await fn();
      } catch (e) {
        Alert.alert(t('audioRoom.title'), t(e instanceof RoomError ? e.key : 'audioRoom.actionFail'));
      } finally {
        if (mountedRef.current) setBusy(false);
        void loadMembers();
      }
    },
    [busy, loadMembers, t],
  );

  const toggleHand = useCallback(() => {
    const raised = !!self?.handRaisedAt;
    void run(() => setHandRaised(live.id, userId, !raised));
  }, [live.id, run, self?.handRaisedAt, userId]);

  const stepDown = useCallback(() => {
    void run(() => leaveStage(live.id, userId));
  }, [live.id, run, userId]);

  const hostAct = useCallback(
    (target: RoomMember, action: HostAction) => {
      void run(() => applyHostAction(live.id, target.userId, action));
    },
    [live.id, run],
  );

  const openMemberActions = useCallback(
    (m: RoomMember) => {
      if (!isHost) return;
      const actions = hostActionsFor(m, live.userId, layout.speakers.length);
      if (actions.length === 0) return;
      Alert.alert(
        t('audioRoom.manage', { name: m.displayName || m.handle }),
        undefined,
        [
          ...actions.map((a) => ({
            text: t(hostActionLabelKey(a)),
            style: (a === 'removeFromRoom' ? 'destructive' : 'default') as 'destructive' | 'default',
            onPress: () => hostAct(m, a),
          })),
          { text: t('common.cancel'), style: 'cancel' as const },
        ],
        { cancelable: true },
      );
    },
    [hostAct, isHost, layout.speakers.length, live.userId, t],
  );

  const leave = useCallback(() => {
    void (async () => {
      await disconnect();
      if (!isHost) await leaveRoomMembership(live.id, userId).catch(() => undefined);
    })();
    onClose();
  }, [disconnect, isHost, live.id, onClose, userId]);

  const endRoom = useCallback(() => {
    Alert.alert(t('audioRoom.endConfirmTitle'), t('audioRoom.endConfirmBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('audioRoom.end'),
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setBusy(true);
            try {
              await endStream(userId, live.id);
            } catch {
              if (mountedRef.current) {
                setBusy(false);
                Alert.alert(t('audioRoom.title'), t('live.endFail'));
              }
              return;
            }
            await disconnect();
            if (!mountedRef.current) return;
            setBusy(false);
            if (onEnded) onEnded(live.id);
            else setPhase('ended');
          })();
        },
      },
    ]);
  }, [disconnect, live.id, onEnded, t, userId]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        root: { flex: 1, backgroundColor: pal.noir },
        topBar: {
          paddingTop: insets.top + Spacing.sm,
          paddingHorizontal: Spacing.md,
          flexDirection: 'row',
          alignItems: 'center',
          gap: Spacing.sm,
        },
        titleWrap: { flex: 1 },
        title: { color: pal.textPrimary, fontFamily: Fonts.bold, fontSize: 16 },
        sub: { color: pal.textSecondary, fontFamily: Fonts.medium, fontSize: 13 },
        scroll: { paddingHorizontal: Spacing.md, paddingBottom: Spacing.xl },
        section: {
          marginTop: Spacing.lg,
          marginBottom: Spacing.sm,
          color: pal.textSecondary,
          fontFamily: Fonts.bold,
          fontSize: 13,
          letterSpacing: 0.4,
        },
        stage: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
        stageItem: { width: 84, alignItems: 'center' },
        name: { marginTop: 4, color: pal.textPrimary, fontFamily: Fonts.medium, fontSize: 12, textAlign: 'center' },
        roleTag: { color: pal.or, fontFamily: Fonts.bold, fontSize: 11 },
        micBadge: {
          position: 'absolute',
          right: 6,
          top: 50,
          width: 22,
          height: 22,
          borderRadius: 11,
          backgroundColor: pal.noirSoft,
          alignItems: 'center',
          justifyContent: 'center',
        },
        handRow: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: Spacing.sm,
          paddingVertical: Spacing.sm,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: pal.border,
        },
        handName: { flex: 1, color: pal.textPrimary, fontFamily: Fonts.medium, fontSize: 14 },
        empty: { color: pal.textSecondary, fontFamily: Fonts.regular, fontSize: 13 },
        listeners: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
        bottom: {
          paddingHorizontal: Spacing.md,
          paddingTop: Spacing.sm,
          paddingBottom: insets.bottom + Spacing.md,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: pal.border,
          backgroundColor: pal.noirElevated,
          gap: Spacing.sm,
        },
        status: { color: pal.textSecondary, fontFamily: Fonts.medium, fontSize: 13, textAlign: 'center' },
        actions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
        pill: {
          flex: 1,
          minHeight: 48,
          borderRadius: Radii.pill,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: Spacing.md,
          backgroundColor: pal.or,
        },
        pillText: { color: pal.onAccent, fontFamily: Fonts.bold, fontSize: 15 },
        pillOutline: { backgroundColor: 'transparent', borderWidth: 1, borderColor: pal.borderStrong },
        pillOutlineText: { color: pal.textPrimary },
        smallPill: {
          minHeight: 36,
          paddingHorizontal: Spacing.md,
          borderRadius: Radii.pill,
          backgroundColor: pal.or,
          alignItems: 'center',
          justifyContent: 'center',
        },
        banner: {
          alignSelf: 'center',
          marginTop: Spacing.sm,
          paddingHorizontal: 14,
          paddingVertical: 6,
          borderRadius: Radii.pill,
          backgroundColor: pal.mediaScrimStrong,
        },
        bannerText: { color: pal.onMedia, fontFamily: Fonts.medium, fontSize: 13 },
        center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.lg, gap: Spacing.md },
        centerTitle: { color: pal.textPrimary, fontFamily: Fonts.bold, fontSize: 18, textAlign: 'center' },
        centerBody: { color: pal.textPrimary, fontFamily: Fonts.regular, fontSize: 15, lineHeight: 22, textAlign: 'center' },
        centerBtn: { alignSelf: 'stretch', flexDirection: 'row' },
      }),
    [insets.bottom, insets.top, pal],
  );

  const Pill = ({
    label,
    onPress,
    outline,
  }: {
    label: string;
    onPress: () => void;
    outline?: boolean;
  }) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.pill, outline && styles.pillOutline, (pressed || busy) && { opacity: 0.7 }]}
    >
      <Text style={[styles.pillText, outline && styles.pillOutlineText]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );

  /** Message centré aux couleurs de la palette sombre (lisible dans tous les thèmes). */
  const Center = ({
    icon = 'mic-outline',
    title,
    body,
    busy: spinning,
    primaryLabel,
    onPrimary,
    secondaryLabel,
    onSecondary,
  }: {
    icon?: keyof typeof Ionicons.glyphMap;
    title?: string;
    body?: string;
    busy?: boolean;
    primaryLabel?: string;
    onPrimary?: () => void;
    secondaryLabel?: string;
    onSecondary?: () => void;
  }) => (
    <View style={styles.center} accessibilityLiveRegion="polite">
      {spinning ? <ActivityIndicator color={pal.or} size="large" /> : <Ionicons name={icon} size={44} color={pal.or} />}
      {title ? <Text style={styles.centerTitle}>{title}</Text> : null}
      {body ? <Text style={styles.centerBody}>{body}</Text> : null}
      {primaryLabel && onPrimary ? (
        <View style={styles.centerBtn}>
          <Pill label={primaryLabel} onPress={onPrimary} />
        </View>
      ) : null}
      {secondaryLabel && onSecondary ? (
        <View style={styles.centerBtn}>
          <Pill label={secondaryLabel} onPress={onSecondary} outline />
        </View>
      ) : null}
    </View>
  );

  const stageMember = (m: RoomMember | null, fallbackHandle: string, isHostTile: boolean) => {
    const id = (m?.userId ?? live.userId).toLowerCase();
    const talking = speaking.has(id) && micLive.has(id);
    const mutedByHost = !!m?.mutedAt;
    const micOff = mutedByHost || !micLive.has(id);
    const name = m?.displayName || m?.handle || fallbackHandle;
    return (
      <Pressable
        key={id}
        style={styles.stageItem}
        onPress={m && !isHostTile ? () => openMemberActions(m) : undefined}
        disabled={!isHost || isHostTile || !m}
        accessibilityRole={isHost && !isHostTile ? 'button' : 'text'}
        accessibilityLabel={talking ? t('audioRoom.speakingA11y', { name }) : name}
      >
        <Avatar
          member={m ?? { avatarUrl: live.hostAvatarUrl ?? null, handle: fallbackHandle }}
          size={60}
          ring={talking ? pal.or : 'transparent'}
          bg={pal.noirSoft}
          fg={pal.textPrimary}
        />
        {micOff ? (
          <View style={styles.micBadge}>
            <Ionicons name="mic-off" size={13} color={mutedByHost ? pal.danger : pal.textPrimary} />
          </View>
        ) : null}
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        {isHostTile ? <Text style={styles.roleTag}>{t('audioRoom.host')}</Text> : null}
      </Pressable>
    );
  };

  const statusText = (() => {
    if (isHost) return null;
    if (self?.role === 'speaker' && self.mutedAt) return t('audioRoom.mutedByHost');
    if (self?.role === 'speaker') return t('audioRoom.youAreSpeaker');
    if (self?.handRaisedAt) return t('audioRoom.requestSent');
    return null;
  })();

  const localMicOn = micLive.has(me);

  return (
    <View style={styles.root}>
      <View style={styles.topBar}>
        {phase === 'connected' ? <OnAirBadge label={t('audioRoom.badge')} /> : null}
        <View style={styles.titleWrap}>
          <Text style={styles.title} numberOfLines={1}>
            {live.title}
          </Text>
          <Text style={styles.sub} numberOfLines={1}>
            {live.hostHandle}
          </Text>
        </View>
        {onReport ? <RoundIconButton icon="flag-outline" label={t('live.watch.report')} onPress={onReport} /> : null}
        <RoundIconButton icon="close" label={t('live.rtc.leave')} onPress={isHost && phase === 'connected' ? endRoom : leave} />
      </View>

      {reconnecting && phase === 'connected' ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>{t('live.rtc.reconnecting')}</Text>
        </View>
      ) : null}

      {phase === 'idle' ? (
        <Center
          icon="mic-outline"
          body={isHost ? t('audioRoom.hostHint') : t('audioRoom.joinHint')}
          primaryLabel={isHost ? t('live.rtc.goLive') : t('audioRoom.join')}
          onPrimary={() => void join()}
        />
      ) : null}
      {phase === 'joining' ? <Center busy body={t('live.rtc.joining')} /> : null}
      {phase === 'waiting' ? (
        <Center busy body={t('audioRoom.waitingStart')} secondaryLabel={t('live.rtc.leave')} onSecondary={leave} />
      ) : null}
      {phase === 'ended' ? (
        <Center
          icon="checkmark-circle-outline"
          title={t('live.rtc.ended')}
          secondaryLabel={t('live.rtc.leave')}
          onSecondary={onClose}
        />
      ) : null}
      {phase === 'removed' ? (
        <Center icon="exit-outline" body={t('audioRoom.removed')} secondaryLabel={t('live.rtc.leave')} onSecondary={onClose} />
      ) : null}
      {phase === 'error' ? (
        <Center
          icon="alert-circle-outline"
          body={t(errorKey)}
          primaryLabel={t('live.rtc.retry')}
          onPrimary={() => void join()}
          secondaryLabel={t('live.rtc.leave')}
          onSecondary={leave}
        />
      ) : null}

      {phase === 'connected' ? (
        <>
          <ScrollView contentContainerStyle={styles.scroll}>
            <Text style={styles.section}>{t('audioRoom.speakers')}</Text>
            <View style={styles.stage}>
              {stageMember(layout.host, live.hostHandle, true)}
              {layout.speakers.map((m) => stageMember(m, m.handle, false))}
            </View>

            {isHost ? (
              <>
                <Text style={styles.section}>{t('audioRoom.hands', { count: layout.hands.length })}</Text>
                {layout.hands.length === 0 ? <Text style={styles.empty}>{t('audioRoom.noHands')}</Text> : null}
                {layout.hands.map((m) => (
                  <View key={m.id} style={styles.handRow}>
                    <Avatar member={m} size={36} bg={pal.noirSoft} fg={pal.textPrimary} />
                    <Text style={styles.handName} numberOfLines={1}>
                      {m.displayName || m.handle}
                    </Text>
                    {hostActionsFor(m, live.userId, layout.speakers.length).includes('accept') ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('audioRoom.accept')}
                        disabled={busy}
                        onPress={() => hostAct(m, 'accept')}
                        style={({ pressed }) => [styles.smallPill, (pressed || busy) && { opacity: 0.7 }]}
                      >
                        <Text style={styles.pillText}>{t('audioRoom.accept')}</Text>
                      </Pressable>
                    ) : (
                      <Text style={styles.empty}>{t('audioRoom.stageFull')}</Text>
                    )}
                    <RoundIconButton icon="ellipsis-horizontal" label={t('audioRoom.manage', { name: m.handle })} onPress={() => openMemberActions(m)} />
                  </View>
                ))}
              </>
            ) : null}

            <Text style={styles.section}>{t('audioRoom.listeners', { count: layout.listeners.length })}</Text>
            <View style={styles.listeners}>
              {layout.listeners.slice(0, 60).map((m) => (
                <Pressable
                  key={m.id}
                  onPress={() => openMemberActions(m)}
                  disabled={!isHost}
                  accessibilityRole={isHost ? 'button' : 'text'}
                  accessibilityLabel={m.handRaisedAt ? t('audioRoom.handRaisedA11y', { name: m.handle }) : m.handle}
                >
                  <Avatar
                    member={m}
                    size={40}
                    ring={m.handRaisedAt ? pal.or : 'transparent'}
                    bg={pal.noirSoft}
                    fg={pal.textPrimary}
                  />
                </Pressable>
              ))}
            </View>
          </ScrollView>

          <View style={styles.bottom}>
            {statusText ? <Text style={styles.status}>{statusText}</Text> : null}
            <View style={styles.actions}>
              {isHost || (self?.role === 'speaker' && !self.mutedAt) ? (
                <RoundIconButton
                  icon={localMicOn ? 'mic' : 'mic-off'}
                  label={localMicOn ? t('audioRoom.micOff') : t('audioRoom.micOn')}
                  onPress={() => void toggleMyMic()}
                  active={localMicOn}
                />
              ) : null}
              {isHost ? <Pill label={t('audioRoom.end')} onPress={endRoom} outline /> : null}
              {!isHost && self?.role === 'speaker' ? <Pill label={t('audioRoom.leaveStage')} onPress={stepDown} outline /> : null}
              {!isHost && self?.role !== 'speaker' ? (
                <Pill
                  label={self?.handRaisedAt ? t('audioRoom.cancelRequest') : t('audioRoom.requestToSpeak')}
                  onPress={toggleHand}
                  outline={!!self?.handRaisedAt}
                />
              ) : null}
            </View>
          </View>
        </>
      ) : null}
    </View>
  );
}
