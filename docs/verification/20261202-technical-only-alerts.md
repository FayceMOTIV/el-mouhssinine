# Alertes développeur réservées aux problèmes techniques

Demande explicite du 2 décembre 2026 : arrêter les mails répétitifs liés aux
impayés des adhérents et conserver uniquement les incidents techniques.

## Périmètre

- `monitorSilentBugs` ne signale plus les champs `paymentFailed` au développeur.
- Les refus connus et annulations ne sont pas classés comme une panne de
  synchronisation simplement parce que la date d'adhésion est passée.
- Un paiement postérieur à l'ancien refus conserve la détection de dérive : un
  indicateur hérité ne doit pas masquer un encaissement non réconcilié.
- Les erreurs serveur, erreurs de requête et incohérences inexpliquées restent
  alertées. Les types de panne gardent des signatures distinctes ; le délai
  anti-spam existant reste appliqué à une même anomalie persistante.
- `healthCheck` continue ses contrôles et sauvegarde ses résultats ; un état
  sain n'envoie plus de mail, y compris le lundi.
- `stripeWebhook`, les factures, membres, accès et reçus de mail ne sont pas
  modifiés. Le rappel doux au troisième refus reste en version 117.

## Vérification

Le corps des deux handlers en production avant modification est identique à
celui du dépôt. Les tests exécutent les vrais handlers via VM et simulent les
frontières Firestore, SMTP, Stripe et Twilio, sans mail réel ni écriture métier.
Six contre-exemples échouent sur la source de production initiale (9 cas).
51 scénarios ciblés passent après correction : 12 sur les alertes et 39 existants
sur renouvellement/rappel adhérent. La revue indépendante a identifié deux
angles morts, corrigés puis couverts : collision des signatures techniques et
indicateur d'échec historique masquant un paiement plus récent.

## Livraison et retour arrière

Livrer seulement `monitorSilentBugs` et `healthCheck`. Le paquet est reconstruit
depuis leur source réellement déployée et ne remplace que les deux handlers.
Les paramètres et références de secrets sont conservés ; aucun secret dans le
paquet de livraison ou ce document. Le code webhook de la branche n'est pas
redéployé avec ce correctif. Conserver les sources/configurations privées avant
modification pour revenir aux deux handlers antérieurs, sans changer les
factures ni rejouer de paiement. Vérifier la source et la configuration après
livraison et observer une prochaine exécution planifiée.

Livraison vérifiée le 2 décembre à 11 h 33 Europe/Paris :
`monitorSilentBugs` version 17 et `healthCheck` version 11, tous deux ACTIVE sous
Node 22. Google a refusé la première soumission sous Node 20 avec
`DEPLOYS_NOT_ALLOWED` : cette migration des deux runtimes est nécessaire au
redéploiement. La source téléchargée après livraison correspond aux cinq
fichiers du paquet ; paramètres, références de secrets, triggers, compte de
service, mémoire et délais sont inchangés. `stripeWebhook` reste en version 117.
Le commit de code livré est `745356e6af1173a4674b92401b55cf2079dfaf54`.
La tâche quotidienne existante conserve son rythme à 09 h Europe/Paris, avec
un périmètre recentré sur les incidents techniques ; les états métier attendus
ne constituent plus le résultat de cette mission.

Un retour arrière doit conserver Node 22 (Node 20 n'est plus redéployable) et
remplacer seulement les deux handlers par leur version sauvegardée. Les
archives et configurations privées permettent cette reconstruction ; ne pas
restaurer un ancien paquet avec des secrets embarqués.

Observation du passage naturel du monitoring à 11 h 37 Europe/Paris :
`monitorSilentBugs: OK — aucune anomalie` à 11:37:17, exécution terminée `ok`,
zéro erreur et zéro log d'envoi d'alerte. L'état anti-spam reste celui du dernier
mail de 08 h 27, inchangé malgré les impayés connus. La recherche Gmail après
livraison ne retrouve aucun nouveau mail de monitoring. Le prochain passage
quotidien de `healthCheck` sous Node 22 reste à observer ; le silence du lundi
et la conservation des alertes de panne sont vérifiés par les tests du handler.
