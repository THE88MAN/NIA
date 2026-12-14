import { fetchFollowAccounts, FOLLOW_LIST_PAGE_SIZE } from '@/lib/follows';
import { getSupabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({ getSupabase: jest.fn(), isSupabaseConfigured: true }));

function client(data: unknown[] = [], error: unknown = null) {
  const query = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    range: jest.fn().mockResolvedValue({ data, error }),
  };
  const from = jest.fn(() => query);
  (getSupabase as jest.Mock).mockReturnValue({ from });
  return { ...query, from };
}

beforeEach(() => jest.clearAllMocks());

it('lists the people who follow the profile, rather than the people it follows', async () => {
  const q = client([{ profile: { id: 'fan', username: 'awa', display_name: 'Awa', avatar_url: 'https://example.com/awa.png' } }]);
  await expect(fetchFollowAccounts('owner', 'followers')).resolves.toEqual({
    accounts: [{ id: 'fan', username: 'awa', displayName: 'Awa', avatarUrl: 'https://example.com/awa.png' }],
    hasMore: false,
  });
  expect(q.from).toHaveBeenCalledWith('follows');
  expect(q.eq).toHaveBeenCalledWith('following_id', 'owner');
  expect(q.select).toHaveBeenCalledWith('profile:profiles!follows_follower_id_fkey!inner(id, username, display_name, avatar_url)');
  expect(q.range).toHaveBeenCalledWith(0, 49);
});

it('uses the opposite relationship for subscriptions and a deterministic order', async () => {
  const q = client();
  await fetchFollowAccounts('owner', 'following', 50);
  expect(q.eq).toHaveBeenCalledWith('follower_id', 'owner');
  expect(q.select).toHaveBeenCalledWith('profile:profiles!follows_following_id_fkey!inner(id, username, display_name, avatar_url)');
  expect(q.order.mock.calls).toEqual([['created_at', { ascending: false }], ['following_id', { ascending: true }]]);
  expect(q.range).toHaveBeenCalledWith(50, 99);
});

it('allows another page without limiting the whole list to the first 50 accounts', async () => {
  client(Array.from({ length: FOLLOW_LIST_PAGE_SIZE }, (_, i) => ({ profile: { id: String(i), username: null, display_name: null, avatar_url: null } })));
  expect((await fetchFollowAccounts('owner', 'followers')).hasMore).toBe(true);
});

it('keeps empty lists distinct from failed reads', async () => {
  client();
  await expect(fetchFollowAccounts('owner', 'followers')).resolves.toEqual({ accounts: [], hasMore: false });
  client([], { message: 'permission denied' });
  await expect(fetchFollowAccounts('owner', 'followers')).rejects.toEqual({ message: 'permission denied' });
  (getSupabase as jest.Mock).mockReturnValue(null);
  await expect(fetchFollowAccounts('owner', 'followers')).rejects.toThrow('unavailable');
});

it('does not request fictitious demo relationships or invent profile data', async () => {
  const q = client([{ profile: null }, { profile: { id: 'real', username: null, display_name: null, avatar_url: null } }]);
  expect((await fetchFollowAccounts('owner', 'followers')).accounts).toEqual([{ id: 'real', username: null, displayName: null, avatarUrl: null }]);
  await expect(fetchFollowAccounts('mock_owner', 'followers')).resolves.toEqual({ accounts: [], hasMore: false });
  await expect(fetchFollowAccounts('', 'followers')).resolves.toEqual({ accounts: [], hasMore: false });
  expect(q.from).toHaveBeenCalledTimes(1);
});
