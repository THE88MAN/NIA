/**
 * Follows — toggle ; mock no-op si Supabase non configuré.
 */
import { getSupabase, isSupabaseConfigured } from '@/lib/supabase';

export type FollowListKind = 'followers' | 'following';
export type FollowAccount = {
  id: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
};

export const FOLLOW_LIST_PAGE_SIZE = 50;

/** Read public profile fields only, through the caller's existing RLS session. */
export async function fetchFollowAccounts(
  userId: string,
  kind: FollowListKind,
  offset = 0,
): Promise<{ accounts: FollowAccount[]; hasMore: boolean }> {
  if (!userId || userId.startsWith('mock_')) return { accounts: [], hasMore: false };
  const sb = getSupabase();
  if (!sb || !isSupabaseConfigured) throw new Error('Follow service unavailable');

  const ownerColumn = kind === 'followers' ? 'following_id' : 'follower_id';
  const accountColumn = kind === 'followers' ? 'follower_id' : 'following_id';
  const start = Math.max(0, Math.floor(offset));
  const { data, error } = await sb
    .from('follows')
    .select(`profile:profiles!follows_${accountColumn}_fkey!inner(id, username, display_name, avatar_url)`)
    .eq(ownerColumn, userId)
    .order('created_at', { ascending: false })
    .order(accountColumn, { ascending: true })
    .range(start, start + FOLLOW_LIST_PAGE_SIZE - 1);

  if (error) throw error;
  const rows = (data || []) as unknown as {
    profile: { id: string; username: string | null; display_name: string | null; avatar_url: string | null } | null;
  }[];
  return {
    accounts: rows.flatMap(({ profile }) => profile ? [{
      id: profile.id,
      username: profile.username,
      displayName: profile.display_name,
      avatarUrl: profile.avatar_url,
    }] : []),
    hasMore: rows.length === FOLLOW_LIST_PAGE_SIZE,
  };
}

export async function isFollowing(
  followerId: string,
  followingId: string,
): Promise<boolean> {
  const sb = getSupabase();
  if (!sb || !isSupabaseConfigured || followerId.startsWith('mock_')) return false;

  const { data, error } = await sb
    .from('follows')
    .select('follower_id')
    .eq('follower_id', followerId)
    .eq('following_id', followingId)
    .maybeSingle();

  if (error) throw error;
  return !!data;
}

/**
 * Toggle follow. Retourne true si abonné après l'opération.
 */
export async function toggleFollow(
  followerId: string,
  followingId: string,
  currentlyFollowing: boolean,
): Promise<boolean> {
  if (followerId === followingId) {
    throw new Error('Impossible de se suivre soi-même');
  }

  const sb = getSupabase();
  if (!sb || !isSupabaseConfigured || followerId.startsWith('mock_')) {
    return !currentlyFollowing;
  }

  if (currentlyFollowing) {
    const { error } = await sb
      .from('follows')
      .delete()
      .eq('follower_id', followerId)
      .eq('following_id', followingId);
    if (error) throw error;
    return false;
  }

  const { error } = await sb.from('follows').insert({
    follower_id: followerId,
    following_id: followingId,
  });
  if (error) {
    if (error.code === '23505') return true;
    throw error;
  }
  return true;
}

export async function fetchFollowingIds(followerId: string): Promise<string[]> {
  const sb = getSupabase();
  if (!sb || !isSupabaseConfigured || followerId.startsWith('mock_')) return [];

  const { data, error } = await sb
    .from('follows')
    .select('following_id')
    .eq('follower_id', followerId);

  if (error) throw error;
  return (data || []).map((row) => row.following_id);
}

export { isSupabaseConfigured };
