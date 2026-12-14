import React from 'react';
import { FlatList, Text } from 'react-native';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import ConnectionsScreen from '@/app/connections/[userId]';
import { fetchFollowAccounts } from '@/lib/follows';
import { setI18nLocale } from '@/lib/i18n';

let mockParams = { userId: 'owner', kind: 'followers', username: 'karamba' };
const mockPush = jest.fn();
const mockBack = jest.fn();
const mockBlocked = new Set<string>();
jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ push: mockPush, back: mockBack }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (cb: () => (() => void) | void) => require('react').useEffect(cb, [cb]),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'viewer' } }) }));
jest.mock('@/context/FeedContext', () => ({ useFeed: () => ({ blockedIds: mockBlocked }) }));
jest.mock('@/context/I18nContext', () => ({
  useI18n: () => ({ t: (key: string) => jest.requireActual('@/lib/i18n').t(key) }),
}));
jest.mock('@/lib/follows', () => ({ fetchFollowAccounts: jest.fn(), FOLLOW_LIST_PAGE_SIZE: 50 }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const fetchAccounts = fetchFollowAccounts as jest.Mock;
const awa = { id: 'awa', username: 'awa', displayName: 'Awa', avatarUrl: null };
let renderer: ReactTestRenderer;
async function render() {
  await act(async () => { renderer = TestRenderer.create(<ConnectionsScreen />); });
}
function list() { return renderer.root.findByType(FlatList); }
function text() { return renderer.root.findAllByType(Text).map((n) => n.props.children).flat().join(' '); }
function button(label: string) {
  return renderer.root.findAll((p) => p.props.accessibilityLabel === label && typeof p.props.onPress === 'function')[0];
}
beforeEach(() => {
  jest.clearAllMocks();
  fetchAccounts.mockReset();
  setI18nLocale('fr');
  mockBlocked.clear();
  mockParams = { userId: 'owner', kind: 'followers', username: 'karamba' };
  fetchAccounts.mockResolvedValue({ accounts: [awa], hasMore: false });
});
afterEach(() => { if (renderer) act(() => renderer.unmount()); });

// The first native list render also transforms React Native's lazy modules
// on a cold CI worker. Keep a bounded allowance for that one initial render.
it('opens an actual follower profile when its row is pressed', async () => {
  await render();
  expect(fetchAccounts).toHaveBeenCalledWith('owner', 'followers', 0);
  expect(text()).toContain('Abonnés');
  expect(text()).toContain('Awa');
  act(() => button('@awa').props.onPress());
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/user/[username]', params: { username: 'awa' } });
  act(() => button('Retour').props.onPress());
  expect(mockBack).toHaveBeenCalled();
}, 15_000);

it('loads subscriptions for the following counter', async () => {
  mockParams.kind = 'following';
  await render();
  expect(fetchAccounts).toHaveBeenCalledWith('owner', 'following', 0);
  expect(text()).toContain('Abonnements');
});

it('shows a real empty state separately from a network error, with a working retry', async () => {
  fetchAccounts.mockRejectedValueOnce(new Error('offline'));
  await render();
  expect(text()).toContain('Impossible de charger la liste');
  expect(text()).not.toContain('Rien pour l’instant');
  const retry = renderer.root.findAll((p) => p.props.accessibilityRole === 'button' && typeof p.props.onPress === 'function' && p.findAllByType(Text).some((n) => n.props.children === 'Réessayer'))[0];
  fetchAccounts.mockResolvedValueOnce({ accounts: [], hasMore: false });
  await act(async () => { retry.props.onPress(); });
  expect(text()).toContain('Rien pour l’instant');
  expect(text()).not.toContain('Impossible de charger la liste');
});

it('appends another page, deduplicates accounts and retries a failed next page', async () => {
  fetchAccounts.mockResolvedValueOnce({ accounts: [awa], hasMore: true });
  await render();
  fetchAccounts.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { list().props.onEndReached(); });
  expect(list().props.data).toEqual([awa]);
  expect(fetchAccounts).toHaveBeenLastCalledWith('owner', 'followers', 50);
  fetchAccounts.mockResolvedValueOnce({ accounts: [awa, { ...awa, id: 'kofi', username: 'kofi' }], hasMore: false });
  const retry = renderer.root.findAll((p) => p.props.accessibilityRole === 'button' && typeof p.props.onPress === 'function' && p.findAllByType(Text).some((n) => n.props.children === 'Réessayer'))[0];
  await act(async () => { retry.props.onPress(); });
  expect(fetchAccounts).toHaveBeenLastCalledWith('owner', 'followers', 50);
  expect(list().props.data.map((a: { id: string }) => a.id)).toEqual(['awa', 'kofi']);
});

it('refreshes from the first page and filters accounts the viewer has blocked', async () => {
  mockBlocked.add('awa');
  await render();
  expect(list().props.data).toEqual([]);
  await act(async () => { list().props.onRefresh(); });
  expect(fetchAccounts).toHaveBeenLastCalledWith('owner', 'followers', 0);
});

it('does not replace a new list with a late response from the previous profile', async () => {
  let resolve!: (value: unknown) => void;
  fetchAccounts.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  await render();
  mockParams = { userId: 'another-owner', kind: 'following', username: 'other' };
  fetchAccounts.mockResolvedValueOnce({ accounts: [{ ...awa, id: 'kofi', username: 'kofi' }], hasMore: false });
  await act(async () => { renderer.update(<ConnectionsScreen />); });
  await act(async () => { resolve({ accounts: [awa], hasMore: true }); });
  expect(list().props.data.map((a: { id: string }) => a.id)).toEqual(['kofi']);
});
