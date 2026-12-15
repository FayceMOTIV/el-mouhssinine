'use strict';

// Les champs de suivi et le canal sont choisis côté serveur.
const channels = {
  announcements: { type: 'announcement', fields: ['titre', 'titreAr', 'contenu', 'contenuAr'] },
  events: { type: 'event', fields: ['titre', 'titreAr', 'description', 'descriptionAr', 'heure', 'lieu', 'lieuAr'] },
  janaza: { type: 'janaza', fields: ['nomDefunt', 'prenomDefunt', 'genre', 'heurePriere', 'salatApres', 'lieu', 'adresseCimetiere', 'phraseAr', 'phraseFr'] },
};
const prayers = {
  apres_fajr: 'Fajr', apres_dhuhr: 'Dhuhr', apres_asr: 'Asr', apres_maghrib: 'Maghrib',
  apres_isha: 'Isha', apres_jumua: 'Jumu’a',
};
const dateFormat = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
});

function parseFields(topic, form, fail) {
  if (typeof form?.actif !== 'boolean') fail('Visibilité manquante.');
  const fields = { actif: form.actif };
  for (const key of channels[topic].fields) {
    if (form[key] == null) continue;
    if (typeof form[key] !== 'string') fail('Champ incorrect.');
    fields[key] = form[key];
  }
  if (topic === 'janaza') {
    if (!fields.nomDefunt?.trim()) fail('Indiquez le nom du défunt.');
    fields.age = form.age === '' || form.age == null ? null : Number(form.age);
    if (fields.age != null && (!Number.isInteger(fields.age) || fields.age < 0)) fail('Âge incorrect.');
  } else if (!fields.titre?.trim()) fail('Indiquez le titre.');
  if (topic === 'announcements') {
    if (!fields.contenu?.trim()) fail('Indiquez le contenu.');
  } else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) fail('Indiquez la date.');
    fields.date = new Date(form.date);
    if (isNaN(fields.date.getTime()) || fields.date.toISOString().slice(0, 10) !== form.date) fail('Date incorrecte.');
  }
  return fields;
}

function shorten(value, limit) {
  const chars = Array.from(value);
  return chars.length <= limit ? value : chars.slice(0, limit - 1).join('') + '…';
}

const parisDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' });
const parisTime = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });

function validateSend(topic, fields, confirmedPast, fail, now = new Date()) {
  const time = topic === 'janaza' ? fields.heurePriere : fields.heure;
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail('Heure incorrecte.');
  if (topic === 'janaza' && !time && !Object.hasOwn(prayers, fields.salatApres)) {
    fail('Choisissez une prière ou précisez une heure.');
  }
  if (!fields.date || confirmedPast === true) return;
  const day = parisDay.format(fields.date);
  const today = parisDay.format(now);
  if (day < today || (day === today && time && time < parisTime.format(now))) {
    fail('Vérifiez la date ou l’heure passée avant de confirmer.');
  }
}

function contentFor(topic, fields) {
  const urgent = topic === 'janaza';
  const title = urgent ? '🕌 Salat Janaza — ' + [fields.prenomDefunt, fields.nomDefunt].filter(Boolean).join(' ')
    : (topic === 'events' ? '📅 ' : '📢 ') + fields.titre;
  let body = fields.contenu;
  if (fields.date) {
    const time = fields.heurePriere || fields.heure;
    const prayer = urgent && prayers[fields.salatApres];
    const when = dateFormat.format(fields.date) + (time ? ' à ' + time : prayer ? ' après ' + prayer : '');
    body = [when, fields.lieu, fields.description || fields.phraseFr].filter(Boolean).join('\n');
  }
  return { title: shorten(title.trim(), 90), body: shorten(body.trim(), 2000) };
}

function preview(content) {
  return { title: content.title, body: shorten(content.body, 200) };
}

function messageFor(topic, id, notification, dispatchId) {
  const janaza = topic === 'janaza';
  const type = channels[topic].type;
  return {
    notification, topic, data: { type, id, dispatchId },
    android: { priority: 'high', notification: { sound: 'default', channelId: janaza ? 'janaza_channel' : topic } },
    apns: { payload: { aps: {
      sound: 'default', contentAvailable: true, badge: 1, category: type.toUpperCase(), 'thread-id': topic,
      ...(janaza && { 'interruption-level': 'time-sensitive' }),
    } } },
  };
}

// Réserver la diffusion et son journal dans la même transaction que la fiche.
// L’appel FCM doit rester hors de la transaction, qui peut être rejouée.
function delivery({ admin, writeUserNotif }, ref, topic, id, fields, source, sentBy) {
  const db = admin.firestore();
  const stamp = () => admin.firestore.FieldValue.serverTimestamp();
  const log = db.collection('notifications_history').doc();
  const dispatchId = log.id;
  const content = contentFor(topic, fields);
  const message = messageFor(topic, id, preview(content), dispatchId);
  // L’historique conserve le texte long même si le push doit rester compact.
  if (Buffer.byteLength(JSON.stringify({ ...message, data: { ...message.data, fullBody: content.body } })) < 1900) {
    message.data.fullBody = content.body;
  }
  const reserve = tx => {
    tx.create(log, {
      ...message.notification, createdAt: stamp(), topic, source, sentBy,
      publicationId: id, dispatchId, status: 'En attente',
    });
    return { publicationDispatchId: dispatchId, publicationStatus: 'pending', publicationStartedAt: stamp() };
  };
  async function send() {
    let messageId;
    try {
      messageId = await admin.messaging().send(message);
    } catch (error) {
      console.error('Réponse FCM non confirmée', topic, error.code);
    }
    const status = messageId ? 'accepted' : 'unconfirmed';
    const result = {
      messageId: messageId || null, status: messageId ? 'success' : 'Non confirmé',
      ...(messageId && { sentAt: stamp(), success: true }),
    };
    // Écritures indépendantes. Une erreur de suivi ne déclenche jamais un nouvel envoi.
    const writes = [
      () => log.update(result),
      () => db.runTransaction(async tx => {
        const current = await tx.get(ref);
        if (current.data()?.publicationDispatchId !== dispatchId) return;
        tx.update(ref, {
          publicationStatus: status,
          ...(messageId && { notificationSent: true, notificationSentAt: stamp() }),
        });
      }),
    ];
    if (messageId) writes.push(() => writeUserNotif({ audience: 'all' }, {
      ...content, type: message.data.type, data: { id, dispatchId, type: message.data.type },
    }));
    const outcomes = await Promise.allSettled(writes.map(async (write, index) => {
      try {
        return await write();
      } catch (error) {
        // Seuls le journal et le statut, liés au même envoi, sont rejouables.
        if (index >= 2) throw error;
        return write();
      }
    }));
    outcomes.forEach((outcome, index) => {
      if (outcome.status === 'rejected') console.error('Suivi incomplet', dispatchId, index, outcome.reason?.code);
    });
    return { status };
  }
  return { reserve, send };
}

// Comparer la version native de l’événement avec celle de la fiche au moment
// de l’écriture. Une création corrigée, supprimée ou déjà traitée n’est plus éligible.
async function reserveSnapshot(db, snap, prepare) {
  if (!snap.updateTime) return false;
  const batch = db.batch();
  const patch = prepare(batch);
  batch.update(snap.ref, patch, { lastUpdateTime: snap.updateTime });
  try {
    await batch.commit();
    return true;
  } catch (error) {
    if (error.code === 9 || error.code === 5) return false;
    throw error;
  }
}

function buildCreatePublication(deps) {
  return async (topic, snap, id) => {
    const row = snap.data();
    if (row.actif !== true || row.notificationSent || row.publicationDispatchId || row.publicationRevision) return null;
    const db = deps.admin.firestore();
    const stamp = () => deps.admin.firestore.FieldValue.serverTimestamp();
    const date = row.date?.toDate?.() || row.date;
    const reject = message => { throw new Error(message); };
    let fields;
    try {
      const form = { ...row };
      if (date instanceof Date) form.date = parisDay.format(date);
      if (topic === 'announcements') form.contenu ||= row.message;
      fields = parseFields(topic, form, reject);
      validateSend(topic, fields, row.confirmedPastDate, reject);
    } catch (error) {
      const recorded = await reserveSnapshot(db, snap, batch => {
        batch.create(db.collection('notifications_history').doc(), {
          topic, publicationId: id, createdAt: stamp(), source: 'create',
          title: 'Diffusion annulée', body: error.message, success: false, status: 'Non envoyée',
        });
        return { publicationStatus: 'skipped', updatedAt: stamp() };
      });
      return recorded ? { status: 'skipped' } : null;
    }
    const attempt = delivery(deps, snap.ref, topic, id, fields, 'create', 'system');
    const reserved = await reserveSnapshot(db, snap, batch => ({
      ...attempt.reserve(batch), updatedAt: stamp(),
    }));
    if (!reserved) return null;
    const result = await attempt.send();
    if (topic === 'janaza' && deps.createNotifBO) {
      await deps.createNotifBO({ type: 'janaza', titre: 'Avis de Janaza', message: 'Un avis de Janaza a été publié.' });
    }
    return result;
  };
}

function buildEditPublication({ admin, HttpsError, isAdmin, checkRateLimit, writeUserNotif }) {
  const stamp = () => admin.firestore.FieldValue.serverTimestamp();
  const fail = (message) => { throw new HttpsError('invalid-argument', message); };
  return async (input, context) => {
    const uid = context.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Connexion requise.');
    if (!await isAdmin(uid)) throw new HttpsError('permission-denied', 'Accès administrateur requis.');
    const { topic, id, action, form, revision, updated, confirmation } = input || {};
    if (!Object.hasOwn(channels, topic) || typeof topic !== 'string' || typeof id !== 'string' ||
      !id || id.includes('/') || !['save', 'preview', 'republish'].includes(action) ||
      !Number.isSafeInteger(revision) || revision < 0) fail('Publication incorrecte.');
    const fields = parseFields(topic, form, fail);
    const notify = action === 'republish';
    if (action !== 'save') validateSend(topic, fields, action === 'preview' || input.confirmedPastDate, fail);
    const notification = action === 'save' ? null : preview(contentFor(topic, fields));
    if (action === 'preview') return notification;
    if (notify) {
      if (notification.title !== confirmation?.title || notification.body !== confirmation?.body) {
        fail('Relisez la notification avant de confirmer.');
      }
      await checkRateLimit(uid, 'sendNotif', 10, 60);
    }

    const db = admin.firestore();
    const ref = db.collection(topic).doc(id);
    const attempt = notify && delivery({ admin, writeUserNotif }, ref, topic, id, fields, 'republish', uid);
    // Une seule validation peut consommer la révision ouverte dans le formulaire.
    // Ne jamais appeler FCM pendant une transaction, qui peut être rejouée.
    await db.runTransaction(async tx => {
      const current = await tx.get(ref);
      if (!current.exists) throw new HttpsError('not-found', 'Cette fiche a été supprimée.');
      const previous = current.data();
      const last = previous.updatedAt;
      const version = last?.seconds == null ? null : last.seconds + ':' + last.nanoseconds;
      if ((previous.publicationRevision ?? 0) !== revision || version !== updated) {
        throw new HttpsError('aborted', 'Cette fiche a changé. Fermez-la puis rouvrez-la avant de continuer.');
      }
      if (previous.publicationStatus === 'pending' && Date.now() - (previous.publicationStartedAt || last)?.toMillis?.() < 120000) {
        throw new HttpsError('failed-precondition', 'Un envoi est déjà en cours. Vérifiez son résultat avant de continuer.');
      }
      if (notify && ['pending', 'unconfirmed'].includes(previous.publicationStatus)
          && input.confirmedUncertain !== true) {
        throw new HttpsError('failed-precondition', 'Vérifiez l’historique avant de confirmer un nouvel envoi.');
      }
      const patch = { ...fields, updatedAt: stamp(), publicationRevision: revision + 1 };
      if (notify) {
        patch.actif = true;
        Object.assign(patch, attempt.reserve(tx));
        if (previous.notificationSent || previous.notificationSentAt) {
          patch.lastAcceptedAt = previous.notificationSentAt || previous.lastAcceptedAt || null;
          patch.notificationSent = false;
          patch.notificationSentAt = null;
        }
        patch.republishedAt = stamp();
        // L'application classe les annonces par createdAt.
        if (topic === 'announcements') {
          patch.originalCreatedAt = previous.originalCreatedAt ?? previous.createdAt ?? null;
          patch.createdAt = stamp();
        }
      } else if (previous.publicationStatus === 'pending') {
        patch.publicationStatus = 'unconfirmed';
      }
      tx.update(ref, patch);
    });
    if (!notify) return { status: 'saved' };

    return attempt.send();
  };
}

module.exports = { buildEditPublication, buildCreatePublication, reserveSnapshot };
