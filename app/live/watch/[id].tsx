/**
 * `/live/watch/[id]` — regarder un live en plein écran (L1).
 * La lecture elle-même est dans components/live/LiveViewerStage(.native).tsx.
 * L2 : entrée « Signaler » (ReportSheet S2, cible « live »), sauf pour l'hôte.
 * Salon vocal (024, kind = 'audio') : LiveAudioRoom, même signalement.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { LiveAudioRoom } from '@/components/live/LiveAudioRoom';
import { LiveViewerStage } from '@/components/live/LiveViewerStage';
import { LiveCenterMessage } from '@/components/live/LiveStageParts';
import { ReportSheet } from '@/components/ReportSheet';
import { useAuth } from '@/context/AuthContext';
import { useI18n } from '@/context/I18nContext';
import { useColors } from '@/context/ThemeContext';
import { mediaPalette } from '@/constants/themes';
import { fetchLiveStreamById, type LiveStreamItem } from '@/lib/live';

export default function LiveWatchScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const streamId = typeof id === 'string' ? id : Array.isArray(id) ? id[0] : '';
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const { t } = useI18n();
  const colors = useColors();
  const [live, setLive] = useState<LiveStreamItem | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [msgKey, setMsgKey] = useState('live.notFound');
  const [reportOpen, setReportOpen] = useState(false);
  const canReport = !!live && !!user?.id && live.userId !== user.id;

  useEffect(() => {
    if (authLoading) return undefined;
    let cancelled = false;
    (async () => {
      if (!user?.id) {
        setMsgKey('live.rtc.errAuth');
        setState('error');
        return;
      }
      if (!streamId) {
        setState('error');
        return;
      }
      try {
        const item = await fetchLiveStreamById(streamId);
        if (cancelled) return;
        if (!item) {
          setMsgKey('live.notFound');
          setState('error');
        } else {
          setLive(item);
          setState('ready');
        }
      } catch {
        if (!cancelled) {
          setMsgKey('live.loadFail');
          setState('error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, streamId, user?.id]);

  const close = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace(`/live/${streamId}` as Href);
  }, [router, streamId]);

  return (
    <View style={[styles.root, { backgroundColor: mediaPalette(colors).noir }]}>
      <StatusBar style="light" />
      {state === 'loading' ? <LiveCenterMessage busy /> : null}
      {state === 'error' ? (
        <LiveCenterMessage
          icon="alert-circle-outline"
          body={t(msgKey)}
          secondaryLabel={t('live.rtc.leave')}
          onSecondary={close}
        />
      ) : null}
      {state === 'ready' && live && user?.id && live.kind === 'audio' ? (
        <LiveAudioRoom
          live={live}
          userId={user.id}
          isHost={live.userId === user.id}
          onClose={close}
          onReport={canReport ? () => setReportOpen(true) : undefined}
        />
      ) : null}
      {state === 'ready' && live && live.kind !== 'audio' ? (
        <LiveViewerStage
          live={live}
          onClose={close}
          onReport={canReport ? () => setReportOpen(true) : undefined}
        />
      ) : null}
      {live && canReport ? (
        <ReportSheet
          visible={reportOpen}
          onClose={() => setReportOpen(false)}
          reporterId={user?.id}
          targetType="live"
          targetId={live.id}
          onDone={(message) => Alert.alert(t('feed.report'), message)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
