const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../index.js'), 'utf8');
const read = (a, b) => source.slice(source.indexOf(a), source.indexOf(b));
const fixture = { titre: 'Nouveau titre', contenu: 'Contenu modifié', date: '2027-01-05',
  nomDefunt: 'EXEMPLE', prenomDefunt: 'TEST', heurePriere: '15:30', heure: '12:30',
  lieu: 'Salle de test', actif: true, genre: 'homme', description: 'Présentation', age: '' };

function make(topic, initial = {}, options = {}) {
  const calls = [], writes = [], inbox = [], history = [], triggers = new Map();
  let current = options.missing ? null : { actif: false, createdAt: 'original', ...initial };
  const time = { seconds: 123, nanoseconds: 456000, toMillis: () => Date.now() };
  const ref = { update: async patch => update(patch) };
  const snap = data => ({ exists: !!data, data: () => data, ref });
  const docContext = { params: { janazaId: 'item', eventId: 'item', announcementId: 'item' } };
  async function update(patch) {
    const before = current;
    current = { ...before, ...patch };
    writes.push(patch);
    const handler = triggers.get(topic + '/update');
    if (handler) await handler({ before: snap(before), after: snap(current) }, docContext);
  }
  let serial = Promise.resolve();
  const db = {
    collection(name) {
      if (name === 'notifications_history') return { add: async row => {
        if (options.historyError) throw Error('history');
        history.push(row);
      } };
      assert.equal(name, topic);
      return { doc(id) { assert.equal(id, 'item'); return ref; } };
    },
    runTransaction(work) {
      const job = serial.then(async () => {
        let patch;
        const tx = { get: async () => snap(current), update: (_, data) => { patch = data; } };
        if (options.retry) await work(tx);
        await work(tx);
        if (patch) await update(patch);
      });
      serial = job.catch(() => {});
      return job;
    },
  };
  class HttpsError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }
  const admin = {
    firestore: Object.assign(() => db, { FieldValue: { serverTimestamp: () => time } }),
    messaging: () => ({ send: async m => {
      calls.push(m);
      if (options.fcmError) throw new Error('inconnu');
      return 'fake-id';
    } }),
  };
  const chain = { https: { onCall: fn => fn, HttpsError }, region: r => {
    assert.equal(r, 'europe-west1'); return chain;
  }, firestore: { document: path => ({
    onCreate: fn => { triggers.set(path.split('/')[0] + '/create', fn); return fn; },
    onUpdate: fn => { triggers.set(path.split('/')[0] + '/update', fn); return fn; },
  }) } };
  const context = {
    functions: chain, exports: {}, admin, isAdmin: async uid => uid === 'admin',
    checkRateLimit: async () => { if (options.limit) throw new HttpsError('resource-exhausted'); },
    writeUserNotif: async (_, row) => inbox.push(row), createNotifBO: async () => {},
    require: name => { assert.equal(name, './editPublication'); return require('../editPublication'); },
    console: { log() {}, error() {} },
  };
  const truncate = source.match(/const truncate = [\s\S]+?\n};/)[0];
  vm.runInNewContext(truncate + '\n' + read('exports.onNewAnnouncement =', '// ==================== NOTIFICATION POPUP'), context);
  const input = { topic, id: 'item', revision: 0, updated: null, form: fixture };
  const run = (action, changes = {}, uid = 'admin') => context.exports.editPublication(
    { ...input, action, ...changes }, { auth: uid ? { uid } : null });
  const create = () => triggers.get(topic + '/create')(snap({ ...fixture, ...current }), docContext);
  return { run, create, update, calls, writes, inbox, history, row: () => current };
}

for (const topic of ['announcements', 'events', 'janaza']) {
  for (const actif of [true, false]) {
    test(topic + ' création initiale actif=' + actif, async () => {
      const h = make(topic, { actif });
      await h.create();
      assert.equal(h.calls.length, actif ? 1 : 0);
    });
    test(topic + ' enregistrement silencieux depuis actif=' + actif, async () => {
      const h = make(topic, { actif, notificationSent: actif });
      assert.equal((await h.run('save')).status, 'saved');
      assert.equal(h.calls.length + h.inbox.length + h.history.length, 0);
      assert.equal(h.row().actif, true);
      assert.equal(h.row().createdAt, 'original');
      assert.equal(h.row().notificationSent, actif);
    });
    test(topic + ' republication depuis actif=' + actif + ' avec ancienne notification', async () => {
      const h = make(topic, { actif, notificationSent: true }, { retry: true });
      const form = { ...fixture, actif: false, fake: 'ignored', notificationSent: false };
      const confirmation = await h.run('preview', { form });
      assert.equal(h.writes.length + h.calls.length, 0);
      assert.equal((await h.run('republish', { confirmation, form })).status, 'accepted');
      assert.equal(h.calls.length, 1);
      const m = h.calls[0];
      assert.deepEqual(m.notification, confirmation);
      assert.equal(m.topic, topic);
      assert.equal(m.data.id, 'item');
      assert.equal(m.android.notification.channelId, topic === 'janaza' ? 'janaza_channel' : topic);
      if (topic === 'janaza') {
        assert.match(m.notification.title, /TEST EXEMPLE/);
        assert.equal(m.apns.payload.aps['interruption-level'], 'time-sensitive');
      }
      if (topic === 'announcements') {
        assert.equal(h.row().originalCreatedAt, 'original');
        assert.notEqual(h.row().createdAt, 'original');
      } else assert.equal(h.row().date.toISOString().slice(0, 10), fixture.date);
      assert.equal(h.row().actif, true);
      assert.equal(h.row().fake, undefined);
      assert.equal(h.row().notificationSent, true);
      assert.equal(h.inbox.length, 1);
      assert.equal(h.history[0].status, 'success');
    });
  }
  test(topic + ' double confirmation simultanée et rejeu', async () => {
    const h = make(topic);
    const confirmation = await h.run('preview');
    const send = () => h.run('republish', { confirmation });
    const results = await Promise.allSettled([send(), send()]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    await assert.rejects(send(), { code: 'aborted' });
    assert.equal(h.calls.length, 1);
    assert.equal(h.history.length, 1);
  });
  test(topic + ' envoi incertain ne marque pas le succès et ne se répète pas', async () => {
    const h = make(topic, {}, { fcmError: true });
    const confirmation = await h.run('preview');
    assert.equal((await h.run('republish', { confirmation })).status, 'unconfirmed');
    assert.equal(h.row().notificationSent, undefined);
    assert.equal(h.inbox.length, 0);
    await assert.rejects(h.run('republish', { confirmation }), { code: 'aborted' });
    assert.equal(h.calls.length, 1);
  });
  test(topic + ' une autre fiche ouverte avant une correction est obsolète', async () => {
    const h = make(topic);
    const confirmation = await h.run('preview');
    await h.run('save');
    await assert.rejects(h.run('republish', { confirmation }), { code: 'aborted' });
    assert.equal(h.calls.length, 0);
    await h.run('republish', { confirmation, updated: '123:456000', revision: 1 });
    assert.equal(h.calls.length, 1);
  });
}
test('janaza : première activation par un ancien backoffice préservée', async () => {
  const h = make('janaza');
  await h.update({ actif: true });
  await h.update({ actif: false });
  await h.update({ actif: true });
  assert.equal(h.calls.length, 1);
});
test('refus avant écriture pour requêtes non valides et non autorisées', async () => {
  const h = make('events');
  await assert.rejects(h.run('save', {}, null), { code: 'unauthenticated' });
  await assert.rejects(h.run('save', {}, 'autre'), { code: 'permission-denied' });
  for (const bad of [{ topic: 'autre' }, { id: 'a/b' }, { action: 'send' }, { revision: -1 },
    { form: { ...fixture, date: '2027-02-29' } }, { form: { ...fixture, titre: '  ' } }, { confirmation: {} }]) {
    await assert.rejects(h.run('republish', bad), { code: 'invalid-argument' });
  }
  assert.equal(h.calls.length + h.writes.length, 0);
});
test('fiche absente, modifiée, en cours ou limite atteinte', async () => {
  for (const [initial, options, code] of [
    [{}, { missing: true }, 'not-found'], [{}, { limit: true }, 'resource-exhausted'],
    [{ updatedAt: { seconds: 1, nanoseconds: 2 } }, {}, 'aborted'],
    [{ publicationStatus: 'pending', updatedAt: { toMillis: () => Date.now() } }, {}, 'failed-precondition'],
  ]) {
    const h = make('events', initial, options);
    const confirmation = await h.run('preview');
    await assert.rejects(h.run('republish', { confirmation }), { code });
    assert.equal(h.calls.length + h.writes.length, 0);
  }
});
test('un problème d’historique ne relance jamais FCM', async () => {
  const h = make('events', {}, { historyError: true });
  const confirmation = await h.run('preview');
  assert.equal((await h.run('republish', { confirmation })).status, 'accepted');
  assert.equal(h.calls.length, 1);
});
