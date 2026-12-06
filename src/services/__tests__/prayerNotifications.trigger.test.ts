/**
 * Crash Crashlytics d742875e… (Android 16, build 1.2.2/49) :
 * notifee.getTriggerNotifications() relit des notifications persistées via
 * Parcel.marshall et lève BadParcelableException dans un thread natif — l'app
 * est tuée, aucun try/catch JS ne l'attrape. Le planificateur ne doit donc
 * JAMAIS appeler getTriggerNotifications, et doit pourtant savoir qu'une
 * notification est déjà programmée à la bonne heure (pas de recréation inutile).
 */
import notifee from '@notifee/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const store = new Map<string, string>();
let scheduledIds: string[] = [];

const notifeeMock = notifee as unknown as Record<string, jest.Mock>;
const storageMock = AsyncStorage as unknown as Record<string, jest.Mock>;

const SETTINGS = {
  enabled: true,
  minutesBefore: 10,
  prayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true },
};

const TIMINGS = {
  Fajr: '06:30',
  Sunrise: '08:00',
  Dhuhr: '13:00',
  Asr: '15:30',
  Maghrib: '17:30',
  Isha: '19:30',
} as any;

const loadModule = () => {
  let mod: typeof import('../prayerNotifications');
  jest.isolateModules(() => {
    mod = require('../prayerNotifications');
  });
  return mod!;
};

beforeEach(() => {
  jest.clearAllMocks();
  store.clear();
  scheduledIds = [];
  jest.useFakeTimers().setSystemTime(new Date('2026-12-07T05:00:00Z'));

  storageMock.getItem.mockImplementation(async (k: string) => store.get(k) ?? null);
  storageMock.setItem.mockImplementation(async (k: string, v: string) => {
    store.set(k, v);
  });
  notifeeMock.getTriggerNotifications = jest.fn(async () => {
    throw new Error('BadParcelableException (thread natif : crash du process)');
  });
  notifeeMock.getTriggerNotificationIds.mockImplementation(async () => [...scheduledIds]);
  notifeeMock.cancelTriggerNotification = jest.fn(async (id: string) => {
    scheduledIds = scheduledIds.filter((s) => s !== id);
  });
  notifeeMock.createTriggerNotification.mockImplementation(async (n: { id: string }) => {
    if (!scheduledIds.includes(n.id)) scheduledIds.push(n.id);
    return n.id;
  });
});

afterEach(() => {
  jest.useRealTimers();
});

test('ne relit jamais le contenu des notifications programmées', async () => {
  const { schedulePrayerNotifications } = loadModule();
  await schedulePrayerNotifications(TIMINGS, SETTINGS);
  await schedulePrayerNotifications(TIMINGS, SETTINGS);
  expect(notifeeMock.createTriggerNotification).toHaveBeenCalled();
  expect(notifeeMock.getTriggerNotifications).not.toHaveBeenCalled();
});

test('ne recrée pas une notification déjà programmée à la bonne heure', async () => {
  const { schedulePrayerNotifications } = loadModule();
  await schedulePrayerNotifications(TIMINGS, SETTINGS);
  const firstRun = notifeeMock.createTriggerNotification.mock.calls.length;
  expect(firstRun).toBeGreaterThan(0);

  notifeeMock.createTriggerNotification.mockClear();
  // Relance de l'app : nouveau module, mémoire vide, seul le stockage persiste.
  const reloaded = loadModule();
  await reloaded.schedulePrayerNotifications(TIMINGS, SETTINGS);
  expect(notifeeMock.createTriggerNotification).not.toHaveBeenCalled();
});

test('recrée une notification dont l’horaire a changé', async () => {
  const { schedulePrayerNotifications } = loadModule();
  await schedulePrayerNotifications(TIMINGS, SETTINGS);
  notifeeMock.createTriggerNotification.mockClear();

  await schedulePrayerNotifications({ ...TIMINGS, Isha: '19:45' }, SETTINGS);
  const ids = notifeeMock.createTriggerNotification.mock.calls.map((c) => c[0].id);
  expect(ids.length).toBeGreaterThan(0);
  expect(ids.every((id: string) => id.includes('isha'))).toBe(true);
});
