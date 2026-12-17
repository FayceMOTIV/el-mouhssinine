import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  addNotificationToHistory,
  getNotificationHistory,
} from '../notificationHistory';

let mockUid: string | null;
const mockGet = jest.fn();
const mockCollection = jest.fn(() => ({
  where: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  get: mockGet,
}));
jest.mock('@react-native-firebase/auth', () => () => ({
  currentUser: mockUid ? { uid: mockUid } : null,
}));
jest.mock('@react-native-firebase/firestore', () =>
  Object.assign(() => ({ collection: mockCollection }), {
    Timestamp: { fromMillis: (ms: number) => ms },
  }),
);

const local = {
  id: 'notif_123',
  title: 'Rappel',
  type: 'prayer',
  timestamp: Date.now(),
};
const remote = (id: string) => ({
  id,
  data: () => ({ title: id, createdAt: { toMillis: () => Date.now() } }),
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGet.mockReset().mockResolvedValue([]);
  mockUid = null;
  (AsyncStorage.getItem as jest.Mock).mockImplementation(async key =>
    key === '@notification_history' ? JSON.stringify([local]) : null,
  );
});

test('invité : affiche les rappels locaux sans lecture Firestore', async () => {
  expect(await getNotificationHistory()).toEqual([local]);
  expect(mockCollection).not.toHaveBeenCalled();
});

test('invité : ignore les anciennes copies de documents distants', async () => {
  (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce(
    JSON.stringify([local, { ...local, id: 'ancien-document' }]),
  );
  expect(await getNotificationHistory()).toEqual([local]);
});

test('membre : fusionne les deux flux et garde les données distantes hors du cache local', async () => {
  mockUid = 'member';
  mockGet
    .mockResolvedValueOnce([remote('perso')])
    .mockResolvedValueOnce([remote('tous')]);
  const history = await getNotificationHistory();
  expect(history.map(item => item.id).sort()).toEqual([
    'notif_123',
    'perso',
    'tous',
  ]);
  expect(mockGet).toHaveBeenCalledTimes(2);
  mockGet.mockResolvedValue([remote('perso')]);
  await addNotificationToHistory('Rappel du soir', 'Texte', 'prayer');
  const stored = JSON.parse(
    (AsyncStorage.setItem as jest.Mock).mock.calls[0][1],
  );
  expect(stored).toHaveLength(2);
  expect(stored).toContainEqual(local);
});

test('une déconnexion pendant le chargement ne livre pas le flux du membre', async () => {
  mockUid = 'member';
  mockGet.mockImplementationOnce(async () => {
    mockUid = null;
    return [remote('perso')];
  });
  expect(await getNotificationHistory()).toEqual([local]);
});

test('un rappel stocké pendant une session reste associé à son compte', async () => {
  mockUid = 'member';
  await addNotificationToHistory('Rappel privé', 'Texte', 'message');
  const stored = (AsyncStorage.setItem as jest.Mock).mock.calls[0][1];
  (AsyncStorage.getItem as jest.Mock).mockImplementation(async key =>
    key === '@notification_history' ? stored : null,
  );
  expect(await getNotificationHistory()).toHaveLength(2);
  mockUid = null;
  expect(await getNotificationHistory()).toEqual([local]);
  mockUid = 'other';
  expect(await getNotificationHistory()).toEqual([local]);
});

test('un ancien avis de cotisation sans propriétaire reste masqué', async () => {
  (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce(
    JSON.stringify([local, { ...local, id: 'notif_legacy', type: 'backoffice' }]),
  );
  expect(await getNotificationHistory()).toEqual([local]);
});

test('un invité retrouve ses annonces locales sans requête distante', async () => {
  await addNotificationToHistory('Horaires', 'Vendredi', 'backoffice');
  const stored = (AsyncStorage.setItem as jest.Mock).mock.calls[0][1];
  (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce(stored);
  expect(await getNotificationHistory()).toContainEqual(
    expect.objectContaining({ title: 'Horaires', ownerUid: null }),
  );
  expect(mockCollection).not.toHaveBeenCalled();
});
