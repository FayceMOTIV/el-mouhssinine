// Node >= 22.13 : node --experimental-vm-modules --test scripts/verify-audio-start.cjs
// Vrais modules TypeScript, frontières React et lecteur natif simulées.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stripTypeScriptTypes } = require('node:module');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');

const source = path => readFileSync(resolve(path), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

async function fixture(os = 'android', state = 'active', verseCount = 1) {
  const calls = [];
  const listeners = new Set();
  const timers = new Map();
  const cleanups = [];
  const effects = [];
  const values = [];
  let cursor = 0;
  let timer = 0;
  const app = {
    currentState: state,
    addEventListener(event, callback) {
      assert.equal(event, 'change');
      listeners.add(callback);
      return { remove: () => listeners.delete(callback) };
    },
  };
  const react = {
    useCallback: f => f,
    useRef: current => ({ current }),
    useState(value) {
      const i = cursor++;
      if (!(i in values)) values[i] = value;
      return [values[i], next => {
        values[i] = typeof next === 'function' ? next(values[i]) : next;
      }];
    },
    useEffect: effect => effects.push(effect),
  };
  const player = {
    async getActiveTrackIndex() { throw Error('uninitialized'); },
    async setupPlayer() { calls.push('setup'); },
    async updateOptions() { calls.push('options'); },
    async reset() { calls.push('reset'); },
    async add() { calls.push('add'); },
    async play() { calls.push('play'); },
    async getPlaybackState() { calls.push('state'); return { state: 'paused' }; },
  };
  const native = {
    default: player, State: { Paused: 'paused' }, Capability: {},
    IOSCategory: {}, IOSCategoryMode: {}, IOSCategoryOptions: {},
    AppKilledPlaybackBehavior: {},
  };
  const noop = () => {};
  const log = { log: noop, error: noop, warn: noop };
  const context = vm.createContext({
    console: log,
    setTimeout(fn, ms) {
      const id = ++timer;
      if (ms < 1000) queueMicrotask(fn);
      else timers.set(id, {fn, ms});
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    require(name) { assert.equal(name, 'react-native-track-player'); return native; },
  });
  const deps = {
    react, 'react-native': { AppState: app, Platform: { OS: os }, Alert: {alert: () => calls.push('alert')} },
    '../utils': {logger: log},
    '@react-native-async-storage/async-storage': {default: {}},
    '../services/quranApi': {getVerseAudioUrl: () => 'test', reciters: []},
  };
  async function load(path) {
    const mod = new vm.SourceTextModule(stripTypeScriptTypes(source(path)), {context, identifier: path});
    await mod.link(name => {
      const exports = deps[name];
      return new vm.SyntheticModule(Object.keys(exports), function () {
        for (const [k,v] of Object.entries(exports)) this.setExport(k,v);
      }, {context});
    });
    await mod.evaluate();
    return mod.namespace;
  }
  const audio = deps['../services/audioPlayer'] = await load('src/services/audioPlayer.ts');
  const {useQuranPlayer} = await load('src/hooks/useQuranPlayer.ts');
  function render() {
    cursor = 0;
    effects.length = 0;
    const verses = Array.from({length: verseCount}, (_, i) => ({number: i + 1, numberInSurah: i + 1}));
    return useQuranPlayer({verses, surahNumber: 1, reciterCode: 'test'});
  }
  return {
    audio, app, calls, player, listeners, timers, render,
    async mount() {
      const api = render();
      for (const effect of effects) {
        const cleanup = effect();
        if (cleanup) cleanups.push(cleanup);
      }
      await flush();
      return api;
    },
    unmount() { for (const cleanup of cleanups) cleanup(); },
    async change(value) {
      app.currentState = value;
      for (const callback of listeners) callback(value);
      await flush();
    },
    async tick() {
      for (const [id, {fn, ms}] of [...timers]) {
        if (ms === 1000 && timers.delete(id)) fn();
      }
      await flush();
    },
  };
}

test('écran verrouillé en cours de vérification, démarrage différé', async () => {
  const f = await fixture();
  f.player.getActiveTrackIndex = async () => {
    f.app.currentState = 'background';
    throw Error('uninitialized');
  };
  assert.equal(await f.audio.setupPlayer(), false);
  assert.deepEqual(f.calls, []);
});

test('app initialement masquée puis visible, une initialisation sans lecture automatique', async () => {
  const f = await fixture('android', 'background');
  await f.mount();
  await f.tick();
  assert.deepEqual(f.calls, []);
  assert.equal(f.render().isInitialized, false);
  await f.change('active');
  await f.change('background');
  await f.change('active');
  assert.equal(f.render().isInitialized, true);
  assert.deepEqual(f.calls, ['setup', 'options']);
  f.unmount();
  assert.equal(f.listeners.size, 0);
});

test('attente concurrente, refus partagé puis reprise unique', async () => {
  const f = await fixture();
  let n = 0;
  f.player.setupPlayer = async () => {
    if (++n === 1) throw Object.assign(Error('denied'), {code:'android_cannot_setup_player_in_background'});
  };
  const setup = f.audio.setupPlayer;
  assert.deepEqual(await Promise.all([setup(), setup(), setup()]), [false,false,false]);
  assert.equal(n, 1);
  assert.deepEqual(await Promise.all([setup(), setup()]), [true,true]);
  assert.equal(n, 2);
});

test('lecteur déjà prêt, reprise en arrière-plan sans nouvelle création', async () => {
  const f = await fixture();
  const api = await f.mount();
  await f.change('background');
  await api.play();
  assert.deepEqual(f.calls, ['setup','options','state','play']);
});

test('lecteur natif lié avant recréation de l’écran, même masqué', async () => {
  const f = await fixture('android','background');
  f.player.getActiveTrackIndex = async () => 0;
  assert.equal(await f.audio.setupPlayer(), true);
  assert.deepEqual(f.calls, []);
});

test('écran fermé avant la seconde tentative, aucune relance', async () => {
  const f = await fixture();
  f.player.setupPlayer = async () => { f.calls.push('denied'); throw Error('denied'); };
  await f.mount();
  f.unmount();
  await f.tick();
  await f.change('active');
  assert.deepEqual(f.calls, ['denied','reset']);
  assert.equal(f.timers.size, 0);
});

test('tentative différée annulée au verrouillage, retour ensuite', async () => {
  const f = await fixture();
  let deny = true;
  f.player.setupPlayer = async () => {
    f.calls.push('setup');
    if (deny) throw Error('denied');
  };
  await f.mount();
  await f.change('background');
  await f.tick();
  assert.deepEqual(f.calls, ['setup']);
  deny = false;
  await f.change('active');
  assert.equal(f.render().isInitialized, true);
  assert.deepEqual(f.calls, ['setup','setup','options']);
});

test('échec de préparation, aucun verset lancé, bouton et chargement cohérents', async () => {
  const f = await fixture('android','background');
  const api = await f.mount();
  await api.playVerseAtIndex(0);
  await api.play();
  assert.deepEqual(f.calls, []);
  assert.equal(f.render().isLoading, false);
  assert.equal(f.render().isInitialized, false);
  assert.equal(f.timers.size, 0);
});

test('état Android inconnu, reprise à la première activation', async () => {
  const f = await fixture('android',null);
  await f.mount();
  assert.deepEqual(f.calls, []);
  await f.change('active');
  assert.equal(f.render().isInitialized, true);
});

test('iOS conserve le démarrage sans condition Android', async () => {
  const f = await fixture('ios','inactive');
  await f.mount();
  assert.equal(f.render().isInitialized, true);
  assert.equal(f.listeners.size, 0);
  assert.deepEqual(f.calls, ['setup','options']);
});

// Contrôle statique de la dépendance réellement installée par npm ci + patch-package.
const library = 'node_modules/react-native-track-player/android/src/main/java/com/doublesymmetry/trackplayer/';
test('natif : relance sans intention bloquée avant la tâche et la notification', () => {
  const kt = source(library + 'service/MusicService.kt');
  const start = kt.slice(kt.indexOf('override fun onStartCommand'), kt.indexOf('private fun startAndStopEmptyNotificationToAvoidANR'));
  const early = start.split('startTask(')[0];
  assert.match(early, /SDK_INT >= Build\.VERSION_CODES\.S && intent == null\) \{\s*stopSelfResult\(startId\)\s*return START_NOT_STICKY/);
  assert.match(start, /return if \(Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.S\) START_NOT_STICKY else START_STICKY/);
});
test('natif : refus de notification traité, autres exceptions propagées', () => {
  const kt = source(library + 'service/MusicService.kt');
  assert.match(kt, /try \{\s*startAndStopEmptyNotificationToAvoidANR\(\)\s*\} catch \(error: IllegalStateException\) \{[^}]*error !is ForegroundServiceStartNotAllowedException\s*\) throw error[^}]*stopSelfResult\(startId\)\s*return START_NOT_STICKY/);
});
test('natif : lancement refusé, nettoyage avant liaison, échec transmis à React', () => {
  const kt = source(library + 'module/MusicModule.kt');
  const start = kt.slice(kt.indexOf('context.startForegroundService(intent)'), kt.indexOf('context.bindService(intent'));
  assert.match(start, /error !is android\.app\.ForegroundServiceStartNotAllowedException\s*\) throw error/);
  assert.match(start, /unregisterReceiver\(receiver\)\s*playerSetUpPromise = null\s*playerOptions = null\s*promise\.reject\("android_cannot_setup_player_in_background", error\)\s*return/);
});

test('Android : les deux émetteurs utilisent le contexte actif fourni par HeadlessJsTaskService', () => {
  const kt = source(library + 'service/MusicService.kt');
  const emitters = kt.slice(kt.indexOf('private fun emit('), kt.indexOf('override fun getTaskConfig'));
  assert.doesNotMatch(emitters, /reactNativeHost\.reactInstanceManager/);
  assert.equal(emitters.match(/reactContext\?\.takeIf \{ it.hasActiveReactInstance\(\) \}/g)?.length, 2);
});

test('la file native ne saute pas de piste en double sous Android, iOS reste inchangé', async () => {
  for (const os of ['android', 'ios']) {
    const registered = [];
    const player = { addEventListener: name => registered.push(name) };
    const native = {default: player, Event: new Proxy({}, {get: (_, name) => name})};
    const module = {};
    vm.runInNewContext(source('service.js'), {
      module, require: name => name === 'react-native' ? {Platform:{OS: os}} : native,
    });
    await module.exports();
    assert.ok(registered.includes('RemotePause'));
    for (const key of ['RemoteNext', 'RemotePrevious']) {
      assert.equal(registered.includes(key), os === 'ios');
    }
  }
});

test('Android en pause : remplacer la piste, attendre la reprise et ne pas lire l’ancien verset', async () => {
  const f = await fixture('android', 'active', 3);
  const api = await f.mount();
  const ids = [];
  f.player.getPlayWhenReady = async () => false;
  f.player.setRate = async () => {};
  f.player.pause = async () => f.calls.push('pause');
  f.player.add = async track => ids.push(track.id.split('-')[1]);
  await api.playVerseAtIndex(0);
  await api.pause();
  await f.change('background');
  await api.nextVerse();
  assert.deepEqual(ids, ['1', '2']);
  assert.equal(f.render().currentVerseIndex, 1);
  assert.equal(f.render().isPlaying, false);
  assert.equal(f.calls.filter(x => x === 'play').length, 1);
  await api.play();
  assert.equal(f.calls.filter(x => x === 'play').length, 2);
  assert.deepEqual(ids, ['1', '2']);
  await api.previousVerse();
  assert.deepEqual(ids, ['1', '2', '1']);
  assert.equal(f.calls.filter(x => x === 'setup').length, 1);
});
