const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Exercise the actual scheduled handlers; all external boundaries are synthetic.
const source = fs.readFileSync(process.env.MONITOR_SOURCE || path.join(__dirname, '..', 'index.js'), 'utf8');
const monitorSource = source.slice(source.indexOf('exports.monitorSilentBugs ='), source.indexOf('// ─── WHATSAPP CRASH ALERT'));
const healthSource = source.slice(source.indexOf('exports.healthCheck ='), source.indexOf('// ==================== STATS TÉLÉCHARGEMENTS'));
const monday = Date.parse('2026-11-30T06:00:00Z');
class FixtureDate extends Date {
  constructor(...args) { super(...(args.length ? args : [monday])); }
  static now() { return monday; }
}
function harness(options = {}) {
  const emails = [], whatsapp = [], writes = [], reads = [];
  const errors = options.technicalError ? [{ id: 'error-1', context: 'stripeWebhook', message: 'synthetic write failure' }] : [];
  const members = options.members || [];
  const snapshot = (rows) => ({ empty: !rows.length, size: rows.length, docs: rows.map((row) => ({
    id: row.id || 'member-test', data: () => row, ref: { update: async () => {} },
  })) });
  const db = {
    collection(name) {
      const filters = [];
      const query = {
        where(field, op, value) { filters.push([field, op, value]); return query; },
        limit() { return query; },
        async get() {
          reads.push({ name, filters });
          if (options.queryFailure === name) throw Error('synthetic unavailable database');
          if (name === 'errors_log') return snapshot(filters.some(([f]) => f === 'screen') ? [] : errors);
          if (name === 'members') {
            if (filters.some(([f]) => f === 'cotisation.dateFin')) return snapshot(members.filter((m) => m.status === 'actif' && m.expired));
            if (filters.some(([f]) => f === 'paymentFailed')) return snapshot(members.filter((m) => m.paymentFailed));
            return snapshot([]);
          }
          if (name === 'donations') return snapshot(options.donations || []);
          if (name === 'admins') return snapshot([{ id: 'admin-test' }]);
          return snapshot([]);
        },
        doc(id) { return {
          async get() {
            if (name === 'system') return { exists: !!options.previousState, data: () => options.previousState || {} };
            const settings = { recusFiscaux: { nom: 'Fixture', adresse: 'Fixture', siren: '000000000', nomSignataire: 'Fixture' }, cotisation: {} };
            return { exists: true, data: () => settings[id] || {} };
          },
          async set(value) { writes.push({ name, id, value }); },
        }; },
      };
      return query;
    },
    batch: () => ({ update() {}, commit: async () => {} }),
  };
  const firestore = Object.assign(() => db, { FieldValue: { serverTimestamp: () => 'synthetic-time' },
    Timestamp: { fromDate: (d) => d, fromMillis: (ms) => new FixtureDate(ms) } });
  const chain = { region: () => chain, pubsub: { schedule: () => chain }, timeZone: () => chain, onRun: (handler) => handler };
  const context = {
    exports: {}, functions: { runWith: () => chain }, admin: { firestore },
    Date: FixtureDate, console: { log() {}, error() {}, warn() {} },
    sendDevAlertEmail: async (subject, body) => emails.push({ subject, body }),
    process: { env: { STRIPE_SECRET_KEY: 'synthetic', STRIPE_WEBHOOK_SECRET: 'synthetic', TWILIO_ACCOUNT_SID: 'synthetic', TWILIO_AUTH_TOKEN: 'synthetic' } },
    require: (name) => {
      if (name === 'twilio') return () => ({ messages: { create: async (message) => whatsapp.push(message) } });
      if (name === 'stripe') return () => ({ balance: { retrieve: async () => {
        if (options.stripeOutage) throw Error('synthetic Stripe outage');
        return {};
      } } });
      throw Error('unexpected dependency');
    },
    BREVO_SMTP_USER: 'fixture', BREVO_SMTP_PASS: 'synthetic', BREVO_FROM_EMAIL: 'sender@example.test', BREVO_FROM_NAME: 'Fixture',
    nodemailer: { createTransport: () => ({ verify: async () => true, sendMail: async (mail) => emails.push(mail) }) },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ applinks: { details: [{ paths: [] }] } }) }),
  };
  vm.runInNewContext(monitorSource + '\n' + healthSource, context);
  return { emails, whatsapp, writes, reads, monitor: context.exports.monitorSilentBugs, health: context.exports.healthCheck };
}

test('known unpaid members do not email or WhatsApp the developer', async () => {
  const h = harness({ members: [{ paymentFailed: true, prenom: 'Fixture', status: 'expire' }] });
  await h.monitor();
  assert.equal(h.emails.length, 0); assert.equal(h.whatsapp.length, 0);
});
test('a normal first or second refusal is not mistaken for reconciliation drift', async () => {
  for (const paymentFailedCount of [1, 2]) {
    const h = harness({ members: [{ status: 'actif', expired: true, paymentFailedCount }] });
    await h.monitor(); assert.equal(h.emails.length, 0);
  }
});
test('a known cancellation does not trigger a drift email', async () => {
  const h = harness({ members: [{ status: 'actif', expired: true, subscriptionCancelPending: true }] });
  await h.monitor(); assert.equal(h.emails.length, 0);
});
test('a technical webhook failure still emails, without adding unpaid members', async () => {
  const h = harness({ technicalError: true, members: [{ paymentFailed: true, prenom: 'UnpaidFixture' }] });
  await h.monitor(); assert.equal(h.emails.length, 1);
  assert.match(h.emails[0].body, /stripeWebhook/); assert.doesNotMatch(h.emails[0].body, /UnpaidFixture|paiement echoue/);
});
test('unexplained active membership drift remains a technical alert', async () => {
  const h = harness({ members: [{ status: 'actif', expired: true, prenom: 'Fixture' }] });
  await h.monitor(); assert.equal(h.emails.length, 1); assert.match(h.emails[0].body, /drift/);
});
test('a failed technical monitor query cannot silently report healthy', async () => {
  const h = harness({ queryFailure: 'errors_log' });
  await h.monitor(); assert.equal(h.emails.length, 1); assert.match(h.emails[0].body, /indisponible/);
});
test('intentional anonymous web donations remain quiet', async () => {
  const h = harness({ donations: [{ id: 'don-test', source: 'web', isAnonymous: true }] });
  await h.monitor(); assert.equal(h.emails.length, 0);
});
test('healthy checks stay saved and silent even on Monday', async () => {
  const h = harness(); await h.health(); assert.equal(h.emails.length, 0);
  const saved = h.writes.find((w) => w.id === 'healthCheck'); assert.equal(saved.value.allOk, true);
});
test('a real technical health failure still sends an email', async () => {
  const h = harness({ stripeOutage: true }); await h.health();
  assert.equal(h.emails.length, 1); assert.match(h.emails[0].subject, /problème/);
  assert.match(h.emails[0].html, /synthetic Stripe outage/);
});

test('an old failure flag does not hide a later paid membership with technical drift', async () => {
  const h = harness({ members: [{ status: 'actif', expired: true, paymentFailed: true, paymentFailedCount: 9,
    paymentFailedAt: '2026-11-27T05:10:00Z', datePaiement: '2026-11-27T07:13:00Z' }] });
  await h.monitor(); assert.equal(h.emails.length, 1); assert.match(h.emails[0].body, /drift/);
});
test('different technical query outages are not hidden by the same cooldown signature', async () => {
  const first = harness({ queryFailure: 'donations' }); await first.monitor();
  const previousState = { ...first.writes.find((w) => w.id === 'monitoring_state').value,
    lastAlertAt: { toMillis: () => monday } };
  const second = harness({ queryFailure: 'members', previousState }); await second.monitor();
  assert.equal(second.emails.length, 1);
});
test('the same persistent technical issue keeps the existing cooldown', async () => {
  const first = harness({ queryFailure: 'donations' }); await first.monitor();
  const previousState = { ...first.writes.find((w) => w.id === 'monitoring_state').value,
    lastAlertAt: { toMillis: () => monday } };
  const second = harness({ queryFailure: 'donations', previousState }); await second.monitor();
  assert.equal(second.emails.length, 0);
});
