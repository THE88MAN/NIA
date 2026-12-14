import React from 'react';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import OwnProfile from '@/app/(tabs)/profile';
import PublicProfile from '@/app/user/[username]';
import { countFollowers, countFollowing, fetchProfileByUsername, fetchVideosByUserId } from '@/lib/profiles';
import { setI18nLocale } from '@/lib/i18n';

const mockPush = jest.fn();
let mockFocusRevision = 0;
const mockUser = { id: 'owner', username: 'karamba', displayName: 'Karamba' };
const mockFeed = { videos: [], savedIds: new Set(), followingIds: new Set(), blockedIds: new Set(), refresh: jest.fn(), toggleFollow: jest.fn() };
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ push: mockPush }),
  useLocalSearchParams: () => ({ username: 'awa' }),
  useFocusEffect: (cb: () => (() => void) | void) => require('react').useEffect(cb, [cb, mockFocusRevision]),
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View, useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: mockUser, signOut: jest.fn() }) }));
jest.mock('@/context/FeedContext', () => ({ useFeed: () => mockFeed }));
jest.mock('@/context/I18nContext', () => ({ useI18n: () => ({ locale: 'fr', t: (key: string) => jest.requireActual('@/lib/i18n').t(key) }) }));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null, isSupabaseConfigured: false }));
jest.mock('@/lib/profiles', () => ({ countFollowers: jest.fn(), countFollowing: jest.fn(), fetchProfileByUsername: jest.fn(), fetchVideosByUserId: jest.fn() }));
jest.mock('@/hooks/useDraftCount', () => ({ useDraftCount: () => 0 }));
jest.mock('@/components/GalleryArtwork', () => ({ GalleryArtwork: () => null }));
jest.mock('@/components/LanguageToggle', () => ({ LanguageToggle: () => null }));
jest.mock('@/components/FirstBadge', () => ({ FirstBadge: () => null }));
jest.mock('@/components/ReportSheet', () => ({ ReportSheet: () => null }));
jest.mock('@/components/MediaThumb', () => ({ MediaThumb: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let renderer: ReactTestRenderer;
async function render(element: React.ReactElement) {
  await act(async () => { renderer = TestRenderer.create(element); });
}
function stat(label: string) {
  return renderer.root.findAll((p) => p.props.accessibilityLabel?.startsWith(`${label} : `) && typeof p.props.onPress === 'function')[0];
}
beforeEach(() => {
  jest.clearAllMocks();
  mockFocusRevision = 0;
  setI18nLocale('fr');
  (countFollowers as jest.Mock).mockResolvedValue(2);
  (countFollowing as jest.Mock).mockResolvedValue(3);
  (fetchVideosByUserId as jest.Mock).mockResolvedValue([]);
  (fetchProfileByUsername as jest.Mock).mockResolvedValue({ id: 'awa-id', username: 'awa', displayName: 'Awa', avatarUrl: '', bio: '', followerCount: 7, followingCount: 8 });
});
afterEach(() => { if (renderer) act(() => renderer.unmount()); });

it('lets the owner open both lists even if their publications fail to load', async () => {
  (fetchVideosByUserId as jest.Mock).mockRejectedValue(new Error('videos offline'));
  await render(<OwnProfile />);
  expect(stat('Abonnés').props.accessibilityLabel).toBe('Abonnés : 2');
  expect(stat('Abonnements').props.accessibilityLabel).toBe('Abonnements : 3');
  act(() => stat('Abonnés').props.onPress());
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/connections/[userId]', params: { userId: 'owner', kind: 'followers', username: 'karamba' } });
  act(() => stat('Abonnements').props.onPress());
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/connections/[userId]', params: { userId: 'owner', kind: 'following', username: 'karamba' } });
});

it('refreshes counts on return and shows an unknown count rather than zero after an error', async () => {
  await render(<OwnProfile />);
  (countFollowers as jest.Mock).mockRejectedValue(new Error('offline'));
  (countFollowing as jest.Mock).mockResolvedValue(9);
  mockFocusRevision += 1;
  await act(async () => { renderer.update(<OwnProfile />); });
  expect(stat('Abonnés').props.accessibilityLabel).toBe('Abonnés : —');
  expect(stat('Abonnements').props.accessibilityLabel).toBe('Abonnements : 9');
  expect(stat('Abonnés').props.disabled).toBe(false);
});

it('opens lists for the viewed public profile, rather than the signed-in user', async () => {
  await render(<PublicProfile />);
  act(() => stat('Abonnés').props.onPress());
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/connections/[userId]', params: { userId: 'awa-id', kind: 'followers', username: 'awa' } });
  act(() => stat('Abonnements').props.onPress());
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/connections/[userId]', params: { userId: 'awa-id', kind: 'following', username: 'awa' } });
});
