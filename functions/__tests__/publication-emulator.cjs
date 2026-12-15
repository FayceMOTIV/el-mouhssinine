// Exécution explicite avec un émulateur Firestore local neuf. Aucun SDK de messagerie.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const host = '127.0.0.1:8895';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, host);
const projectId = 'demo-el-mouhssinine';
process.env.GCLOUD_PROJECT = projectId;
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId });
for (const key of ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy']) delete process.env[key];
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : net._normalizeArgs(args)[0];
  assert.ok(['localhost','127.0.0.1','::1'].includes(options.host) && Number(options.port) === 8895);
  return connect.apply(this, args);
};
const admin = require('firebase-admin');
const { HttpsError } = require('firebase-functions').https;
admin.initializeApp({ projectId });
const db = admin.firestore();
const sends = [], inbox = [];
const source = fs.readFileSync(require.resolve('../index.js'), 'utf8');
const fake = {
  firestore: admin.firestore,
  messaging: () => ({ send: async message => {
    sends.push(message);
    return 'mock-' + sends.length;
  } }),
};
const chain = {
  region: () => chain,
  https: { onCall: fn => fn, HttpsError },
  firestore: { document: () => ({ onWrite: fn => fn }) },
};
const deps = {
  admin: fake, functions: chain, exports: {}, isAdmin: () => true,
  require: path => { assert.equal(path, './editPublication'); return require('../editPublication'); },
  checkRateLimit: () => {}, sanitizeString: x => x, truncate: (x, n) => x.slice(0, n),
  writeUserNotif: async (_, row) => inbox.push(row), console, Buffer, Date,
};
const { buildEditPublication, buildCreatePublication } = require('../editPublication');
const edit = buildEditPublication({ ...deps, HttpsError });
const create = buildCreatePublication(deps);
const block = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
vm.runInNewContext(block('exports.onNotificationFromBackoffice =', '// ==================== RAPPEL JUMU') +
  block('exports.getNotificationStats =', '// ==================== NOTIFICATION NOUVEAU MESSAGE'), deps);
const user = { auth: { uid: 'demo' } };
const form = { titre: 'Test local', contenu: 'Exemple', description: 'Exemple', nomDefunt: 'TEST',
  date: '2099-01-03', salatApres: 'apres_asr', actif: true };
const parallel = fn => Promise.all([fn(), fn(), fn()]);
async function run(topic) {
  const ref = db.collection(topic).doc(randomUUID());
  await ref.create({ ...form, actif: false, notificationSent: true });
  const call = (action, extra) => edit({ id: ref.id, topic, form, revision: 0, updated: null, action, ...extra }, user);
  const start = sends.length;
  await call('save');
  assert.equal(sends.length, start);
  const { updatedAt: last } = (await ref.get()).data();
  const confirmation = await call('preview');
  console.log(topic, "republication");
  const results = await parallel(() => call('republish', {
    revision: 1, updated: last.seconds + ':' + last.nanoseconds, confirmation,
  }).then(r => r.status, e => e.code));
  assert.deepEqual(results.sort(), ['aborted', 'aborted', 'accepted']);
  assert.equal(sends.length, start + 1);
  const item = (await ref.get()).data();
  assert.equal(item.publicationStatus, 'accepted');
  assert.equal(item.publicationDispatchId, sends.at(-1).data.dispatchId);
  assert.equal(inbox.at(-1).data.dispatchId, item.publicationDispatchId);
  assert.equal((await db.collection('notifications_history').doc(item.publicationDispatchId).get()).data().status, 'success');

  console.log(topic, "creation");
  const fresh = db.collection(topic).doc(randomUUID());
  await fresh.create({ ...form, date: new Date(form.date) });
  const snap = await fresh.get();
  await parallel(() => create(topic, snap, fresh.id));
  assert.equal(sends.length, start + 2);
  const late = db.collection(topic).doc(randomUUID());
  await late.create(form);
  const stale = await late.get();
  await late.update({ titre: 'Correction', actif: false });
  await create(topic, stale, late.id);
  assert.equal(sends.length, start + 2);
  await assert.rejects(deps.exports.sendManualNotification({
    title: 'Test', body: 'Test', topic, data: { id: ref.id },
  }, user), { code: 'failed-precondition' });
  assert.equal(sends.length, start + 2);

  console.log(topic, "module notifications");
  const other = db.collection('notifications').doc(randomUUID());
  await other.create({ titre: 'Test', message: 'Test', topic, statut: 'envoyee' });
  const after = await other.get();
  await parallel(() => deps.exports.onNotificationFromBackoffice({ after }, { params: { notificationId: other.id } }));
  assert.equal(sends.length, start + 3);
  assert.equal(sends.at(-1).android.notification.channelId, topic === 'janaza' ? 'janaza_channel' : topic);
  assert.equal(sends.at(-1).data.dispatchId, inbox.at(-1).data.dispatchId);
  assert.equal(inbox.length, sends.length);
  console.log(topic, 'save=0, republish=1/3, creation=1/3, obsolete=0, manual=0, backoffice=1/3');
}

(async () => {
  try {
    await db.collection('notifications_history').add({ envoyeeA: new Date(), messageId: 'legacy' });
    await db.collection('notifications_history').add({ sentAt: new Date(), success: false, status: 'Non confirmé' });
    await db.collection('notifications_history').add({ createdAt: new Date(), status: 'En attente' });
    for (const topic of ['announcements','events','janaza']) await run(topic);
    const stats = await deps.exports.getNotificationStats({}, user);
    assert.deepEqual([stats.total, stats.success, stats.failed, stats.pending, stats.unconfirmed], [12, 10, 0, 1, 1]);
    console.log('Journal validé', stats.total, 'entrées,', sends.length, 'envois fictifs.');
    const saved = inbox.length;
    const start = sends.length;
    for (const topic of ['prayer_reminders', 'inconnu', 'membres', 'non_membres']) {
      const ref = db.collection('notifications').doc(randomUUID());
      await ref.create({ titre: 'Test', message: 'Test', topic, statut: 'envoyee' });
      await deps.exports.onNotificationFromBackoffice({ after: await ref.get() }, { params: { notificationId: ref.id } });
    }
    assert.deepEqual(sends.slice(start).map(m => m.topic), ['members', 'non_members']);
    assert.equal(inbox.length, saved);
    console.log('Groupes inconnus et restreints, aucun envoi général et aucune entrée publique.');
  } finally {
    await db.terminate();
    await admin.app().delete();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
