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
