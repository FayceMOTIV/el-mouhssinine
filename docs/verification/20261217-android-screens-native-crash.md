# Android SIGSEGV — correctif local du 17 décembre 2026

## Résultat

Correctif local préparé sur `codex/fix-android-screens-race-20261217`, à partir de
`0dbfe4ca5d69ad53413ea7df6b7ee6ff142e86ea` (candidat Android 1.2.3 / 50).
Il conserve les corrections Notifee et audio présentes sur cette base.
Aucun build de l'application, push, envoi OTA ou déploiement effectué.

## Diagnostic directement vérifié

- Crashlytics : issue `042ac2c3f803f56e1b15dd6b73e4c927`, Android,
  version **1.2.2 (49)**, événement du 16 décembre à **18 h 43 min 17 s Paris**.
- Rapport du 10 au 17 décembre : **un événement, un utilisateur touché** pour
  cette issue. Aucun événement de cette issue sur une autre version observé dans
  ce rapport ; cela ne qualifie pas les versions sans trafic mesuré.
- Trace native : SIGSEGV, `libreactnative.so`, adresse relative `0x433f94`.
  Les adresses de l'AAR ARM64 React Native 0.83.1 en cache correspondent à
  `MountingCoordinator::pullTransaction` et au dispatch virtuel
  `shouldOverridePullTransaction`. La trace reçue ne contient pas de Build ID
  permettant d'attester l'identité binaire avec l'installation touchée.
- La dépendance verrouillée `react-native-screens` 4.19.0 contient bien
  l'initialisation concurrente non protégée du listener, et un callback capturant
  le pointeur `this` du proxy. Le scénario de concurrence est présent dans
  `ScreensModule.initialize` / `onHostResume`.

Cette correspondance rend le défaut corrigé en amont très probable ; le crash
exact de l'appareil concerné n'a pas été reproduit localement.

## Correction

Rétroportage de la [PR officielle 4413](https://github.com/software-mansion/react-native-screens/pull/4413)
dans `patches/react-native-screens+4.19.0.patch`. Les quatre fichiers sont repris
sans modification de leur contenu final ; seul `cpp/legacy/` devient `cpp/`,
conformément à l'arborescence de 4.19.0.

- Listener unique initialisé de façon sûre, conservé pendant la vie du processus.
- Callback protégé par mutex, avec référence Java capturée par valeur.
- Jeton de propriété : la fermeture d'un ancien proxy ne désarme pas le nouveau.
- Installation et invalidation sérialisées ; transaction conservée quand le
  callback est désarmé.

Aucune migration de React Native, Expo ou navigation ; aucun changement du
lockfile, du paiement, des données adhérents ou de l'interface.

## Vérifications réellement exécutées

- Installation indépendante du lockfile : `npm ci --ignore-scripts --offline --no-audit --no-fund`.
- `patch-package --error-on-fail` : cinq patches appliqués, dont celui de Screens.
- `node scripts/verify-screens-removal-listener.cjs` : six groupes de contrôles
  natifs verts, AddressSanitizer et UndefinedBehaviorSanitizer sans erreur.
- `LISTENER_SANITIZER=thread node scripts/verify-screens-removal-listener.cjs` :
  mêmes contrôles verts, ThreadSanitizer sans course signalée.
- Contrôles : mutations conservées, filtrage des retraits, désarmement, ancien
  jeton, libération des captures, callback en vol pendant invalidation, réentrée,
  36 000 opérations concurrentes par passage.
- Les tests compilent le véritable `RNSScreenRemovalListener.cpp` modifié avec
  des types React minimaux ; ils ne simulent pas JNI ou le démarrage Fabric.
- Vérification `clang++ -fsyntax-only` des deux fichiers C++ modifiés avec les
  vrais en-têtes React Native 0.83.1/fbjni et le NDK Android ARM64 : verte.
  Aucun binaire de l'application généré.
- `node --experimental-vm-modules scripts/verify-audio-start.cjs` : **16/16**.
  Le premier lancement sans ce flag avait échoué sur `vm.SourceTextModule`,
  puis a été corrigé au niveau de la commande, sans modifier les tests.
- ESLint du nouveau lanceur et contrôle de whitespace : verts.

La revue indépendante a détecté un essai intermédiaire de patch sans contexte
que patch-package annonçait appliqué tout en décalant des insertions. Cet essai
a été abandonné. Le patch final conserve son contexte ; les lignes vides de
contexte sont représentées par une suppression/ajout équivalente. Réinstallation
depuis les quatre fichiers vierges, comparaison octet par octet avec le
rétroportage amont vérifié, puis relecture native ARM64 effectuées sur ce patch
final. Aucun contrôle de whitespace ou test n'a été désactivé.

## Revue critique et limites

La revue distingue le défaut prouvé dans la dépendance de l'attribution probable
de ce crash. Le correctif upstream est conservé sans adaptation logique ; le
verrou du callback est relâché avant son invocation, et les captures restent
vivantes pendant un appel en vol. Les deux tests de sanitizer complètent les
contrôles fonctionnels mais ne prouvent pas la stabilité sur téléphone.

Revue indépendante finale favorable pour le candidat local : aucun défaut
bloquant supplémentaire prouvé ; six groupes natifs rejoués sous ASan/UBSan et
TSan, 16/16 audio et whitespace à nouveau verts sur les fichiers finaux.

Le package contient déjà les autres corrections Android du candidat précédent.
La correction native nécessite une nouvelle compilation Android et une recette
sur appareil : démarrages à froid répétés, navigation, retour d'arrière-plan,
audio et notifications. Une OTA JavaScript ne peut pas livrer ce changement.
La résolution en production reste non vérifiée.

Les règles du dépôt demandent une validation avant build/déploiement et une
sauvegarde Git distante avant build. La prochaine étape est l'accord sur le
build Android de test et sa sauvegarde sur une branche dédiée, puis la recette
avant toute publication aux adhérents. Vérifier le prochain versionCode libre
avant de produire un artefact ; ne pas réutiliser aveuglément le code 50.

Retour arrière avant livraison : retirer uniquement le nouveau patch et
réinstaller depuis le lockfile. Après livraison, un retrait nécessite un autre
build natif avec un versionCode supérieur ; les correctifs audio restent à
préserver. Ne pas fermer l'issue Crashlytics avant observation de la version
corrigée avec un trafic suffisant.
