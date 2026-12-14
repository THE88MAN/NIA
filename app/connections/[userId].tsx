import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/context/AuthContext';
import { useFeed } from '@/context/FeedContext';
import { useColors } from '@/context/ThemeContext';
import { useI18n } from '@/context/I18nContext';
import { Fonts, Spacing } from '@/constants/theme';
import { fetchFollowAccounts, FOLLOW_LIST_PAGE_SIZE, type FollowAccount } from '@/lib/follows';

function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] || '' : value || '';
}

export default function ConnectionsScreen() {
  const params = useLocalSearchParams<{ userId: string; kind?: string; username?: string }>();
  const userId = param(params.userId);
  const kind = param(params.kind) === 'following' ? 'following' : 'followers';
  const username = param(params.username);
  const router = useRouter();
  const { user } = useAuth();
  const { blockedIds } = useFeed();
  const { t } = useI18n();
  const colors = useColors();
  const [accounts, setAccounts] = useState<FollowAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const request = useRef(0);
  const busy = useRef(false);

  const load = useCallback(async (offset = 0) => {
    if (offset > 0 && busy.current) return;
    const revision = ++request.current;
    busy.current = true;
    setFailed(false);
    if (offset === 0) {
      setLoading(true);
      setAccounts([]);
      setHasMore(false);
      setNextOffset(0);
    } else {
      setLoadingMore(true);
    }
    try {
      const page = await fetchFollowAccounts(userId, kind, offset);
      if (revision !== request.current) return;
      setAccounts((previous) => [...new Map(
        [...(offset ? previous : []), ...page.accounts].map((a) => [a.id, a]),
      ).values()]);
      setHasMore(page.hasMore);
      setNextOffset(offset + FOLLOW_LIST_PAGE_SIZE);
    } catch {
      if (revision === request.current) setFailed(true);
    } finally {
      if (revision === request.current) {
        busy.current = false;
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [userId, kind]);

  // Reload after returning from a profile; discard responses for a previous
  // profile, list, session or screen that has lost focus.
  useFocusEffect(useCallback(() => {
    void load();
    return () => { request.current += 1; busy.current = false; };
  }, [load, user?.id]));

  const styles = useMemo(() => StyleSheet.create({
    safe: { flex: 1, backgroundColor: colors.noir },
    header: { flexDirection: 'row', alignItems: 'center', padding: Spacing.md, gap: Spacing.md },
    back: { padding: Spacing.sm },
    heading: { flex: 1 },
    title: { color: colors.sable, fontFamily: Fonts.bold, fontSize: 20 },
    handle: { color: colors.textSecondary, fontFamily: Fonts.regular, fontSize: 13 },
    list: { flexGrow: 1, paddingHorizontal: Spacing.lg, paddingBottom: Spacing.xl },
    row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.md, minHeight: 64 },
    avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.noirSoft, alignItems: 'center', justifyContent: 'center' },
    name: { color: colors.sable, fontFamily: Fonts.medium, fontSize: 16 },
    names: { flex: 1 },
    status: { alignItems: 'center', padding: Spacing.xl, gap: Spacing.md },
    message: { color: colors.textSecondary, fontFamily: Fonts.regular, textAlign: 'center' },
    retry: { padding: Spacing.md },
    retryText: { color: colors.or, fontFamily: Fonts.bold },
  }), [colors]);

  const retry = (
    <View style={styles.status}>
      <Text style={styles.message}>{t('safety.loadError')}</Text>
      <Pressable accessibilityRole="button" style={styles.retry} onPress={() => void load(nextOffset)}>
        <Text style={styles.retryText}>{t('safety.retry')}</Text>
      </Pressable>
    </View>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <Pressable style={styles.back} accessibilityRole="button" accessibilityLabel={t('common.back')} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={colors.sable} />
        </Pressable>
        <View style={styles.heading}>
          <Text style={styles.title}>{t(kind === 'followers' ? 'profile.followers' : 'profile.following')}</Text>
          {username ? <Text style={styles.handle}>@{username}</Text> : null}
        </View>
      </View>
      <FlatList
        data={loading ? [] : accounts.filter((a) => !blockedIds.has(a.id))}
        keyExtractor={(a) => a.id}
        contentContainerStyle={styles.list}
        refreshing={loading}
        onRefresh={() => void load()}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (hasMore && !loading && !loadingMore && !failed) void load(nextOffset);
        }}
        ListEmptyComponent={loading ? (
          <View style={styles.status}><ActivityIndicator color={colors.or} accessibilityLabel={t('common.loading')} /></View>
        ) : !failed ? (
          <View style={styles.status}><Text style={styles.message}>{t('notifications.emptyTitle')}</Text></View>
        ) : null}
        ListFooterComponent={failed ? retry : loadingMore ? (
          <View style={styles.status}><ActivityIndicator color={colors.or} /></View>
        ) : null}
        renderItem={({ item }) => (
          <Pressable
            style={styles.row}
            disabled={!item.username}
            accessibilityRole={item.username ? 'button' : undefined}
            accessibilityLabel={item.username ? `@${item.username}` : undefined}
            onPress={() => {
              if (item.username) router.push({ pathname: '/user/[username]', params: { username: item.username } });
            }}
          >
            {item.avatarUrl ? <Image source={{ uri: item.avatarUrl }} style={styles.avatar} /> : (
              <View style={styles.avatar}><Ionicons name="person-outline" size={24} color={colors.textMuted} /></View>
            )}
            <View style={styles.names}>
              <Text style={styles.name} numberOfLines={1}>{item.displayName || item.username || t('notifications.someone')}</Text>
              {item.username ? <Text style={styles.handle} numberOfLines={1}>@{item.username}</Text> : null}
            </View>
            {item.username ? <Ionicons name="chevron-forward" size={20} color={colors.textMuted} /> : null}
          </Pressable>
        )}
      />
    </SafeAreaView>
  );
}
