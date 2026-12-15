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

function preview(topic, fields) {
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
  return { title: shorten(title.trim(), 90), body: shorten(body.trim(), 200) };
}

function messageFor(topic, id, notification) {
  const janaza = topic === 'janaza';
  const type = channels[topic].type;
  return {
    notification, topic, data: { type, id },
    android: { priority: 'high', notification: { sound: 'default', channelId: janaza ? 'janaza_channel' : topic } },
    apns: { payload: { aps: {
      sound: 'default', badge: 1, category: type.toUpperCase(), 'thread-id': topic,
      ...(janaza && { 'interruption-level': 'time-sensitive' }),
    } } },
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
    const notification = action === 'save' ? null : preview(topic, fields);
    if (action === 'preview') return notification;
    if (notify) {
      if (notification.title !== confirmation?.title || notification.body !== confirmation?.body) {
        fail('Relisez la notification avant de confirmer.');
      }
      await checkRateLimit(uid, 'sendNotif', 10, 60);
    }

    const db = admin.firestore();
    const ref = db.collection(topic).doc(id);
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
      if (previous.publicationStatus === 'pending' && Date.now() - last?.toMillis?.() < 120000) {
        throw new HttpsError('failed-precondition', 'Un envoi est déjà en cours. Vérifiez son résultat avant de continuer.');
      }
      const patch = { ...fields, updatedAt: stamp(), publicationRevision: revision + 1 };
      if (notify) {
        patch.actif = true;
        patch.publicationStatus = 'pending';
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

    let messageId;
    const message = messageFor(topic, id, notification);
    try {
      messageId = await admin.messaging().send(message);
    } catch (error) {
      // Même en cas de réponse perdue, aucun nouvel envoi automatique.
      console.error('Échec de confirmation FCM', topic, error.code);
    }
    const status = messageId ? 'accepted' : 'unconfirmed';
    try {
      await db.runTransaction(async tx => {
        const current = await tx.get(ref);
        if (current.data()?.publicationRevision !== revision + 1) return;
        tx.update(ref, {
          publicationStatus: status,
          ...(messageId && { notificationSent: true, notificationSentAt: stamp() }),
        });
      });
    } catch (error) {
      console.error('Statut de republication non enregistré', topic, error.code);
    }
    // Une erreur de journalisation ne doit jamais provoquer un renvoi.
    try {
      if (messageId) await writeUserNotif({ audience: 'all' }, {
        ...notification, type: message.data.type, data: message.data,
      });
      await db.collection('notifications_history').add({
        ...notification, topic, source: 'republish', publicationId: id,
        messageId: messageId || null, success: Boolean(messageId), sentBy: uid,
        createdAt: stamp(), sentAt: stamp(), status: messageId ? 'success' : 'Non confirmé',
      });
    } catch (error) {
      console.error('Historique de republication incomplet', topic, error.code);
    }
    return { status };
  };
}

module.exports = { buildEditPublication };
