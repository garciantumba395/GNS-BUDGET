# GNS Budget sur Android (APK)

L'APK embarque **les fichiers web de l'application** (via [Capacitor](https://capacitorjs.com)) : il fonctionne **hors ligne**, sans GitHub Pages, et les données restent dans l'appareil (stockage local de la WebView). Identifiant : `app.gnsbudget`, nom affiché « GNS Budget ».

## Installer l'APK sur un téléphone

1. Récupérez `gns-budget-debug.apk` (fourni par le propriétaire, ou artefact du workflow GitHub Actions « APK Android (debug) »).
2. Copiez-le sur le téléphone (câble, Bluetooth, WhatsApp/e-mail, clé USB…) et ouvrez-le depuis l'application **Fichiers**.
3. Android demande d'**autoriser l'installation depuis cette source** (« Sources inconnues » / « Installer des applications inconnues ») pour l'application qui a ouvert le fichier (Fichiers, Chrome, WhatsApp…). Autorisez, puis revenez en arrière et appuyez sur **Installer**.
4. Si Play Protect affiche un avertissement (« application non reconnue »), c'est normal pour un APK installé à la main : choisissez **Installer quand même**.
5. Pour vérifier l'intégrité du fichier : `sha256sum gns-budget-debug.apk` doit donner la somme communiquée avec l'APK.

Android 8.0 (API 26) ou plus récent est requis.

## Limites de cette version

- **Google Drive est absent de l'APK.** Google refuse la connexion OAuth dans une WebView ; la section Drive est donc masquée (détection de `Capacitor.isNativePlatform()` dans `native.js`). Utilisez la **sauvegarde par fichier** (chiffrée avec une phrase secrète si vous le souhaitez) : elle ouvre la feuille de partage d'Android, d'où vous pouvez l'enregistrer dans Fichiers, l'envoyer par WhatsApp/e-mail, etc. La version web (navigateur) garde Drive.
- **Export CSV / sauvegarde** : même mécanisme (fichier écrit dans le cache de l'application puis partage).
- **Rapports PDF** : `window.print()` n'existe pas dans la WebView, donc l'APK dessine le PDF lui-même (`pdf.js`, sans dépendance, à partir du même contenu que l'impression du navigateur : `report.js`) puis l'ouvre dans la feuille de partage Android (enregistrer dans Fichiers/Drive, envoyer par WhatsApp ou e-mail). Testé : structure du fichier, accents, pagination, lecture par poppler. **Non testé sur téléphone** : rendu dans les lecteurs PDF d'Android.
- **Partage de SMS** : dans Messages, appui long sur un SMS d'opérateur → Partager → GNS Budget (selon l'application Messages ; le copier-coller marche toujours). L'APK déclare seulement un filtre « recevoir du texte » : **aucune permission de lecture des SMS**. Le texte est analysé sur l'appareil et rien n'est enregistré avant votre confirmation.
- **Restauration** : « Restaurer un fichier » ouvre le sélecteur de fichiers d'Android.
- **Synchronisation entre appareils** : Réglages → « Synchroniser mes appareils ». Deux codes (QR ou texte) à échanger en personne, puis un canal direct chiffré. Le scan du QR utilise la **caméra** : Android la demande **au moment où vous appuyez sur « Scanner avec la caméra »** ; si vous refusez, collez le code (envoyé par message) à la place. Fonction non testée sur un vrai téléphone au moment de la rédaction : signalez tout souci.
- **Deux permissions Android** : `INTERNET` (accordée à l'installation, sans fenêtre) pour les taux de change en ligne et la synchronisation directe, et `CAMERA` (demandée seulement pour scanner le QR ; l'application s'installe aussi sans caméra). L'application n'a pas de serveur ; la requête (`GET` vers open.er-api.com, repli sur currency-api.pages.dev puis cdn.jsdelivr.net) ne contient aucune donnée de l'application. Option désactivable dans Réglages. Le trafic non chiffré est interdit (`usesCleartextTraffic=false`). Aucune police Google n'est chargée.
- **Rappels de dettes** (`@capacitor/local-notifications`) : notifications **locales** programmées par Android (onglet Dettes → Rappels par notification). La permission `POST_NOTIFICATIONS` (Android 13+) n'est demandée qu'à l'activation ; `RECEIVE_BOOT_COMPLETED` (reprogrammation après redémarrage) et `WAKE_LOCK` viennent du plugin ; l'alarme exacte (`SCHEDULE_EXACT_ALARM`) est **retirée** du manifeste : l'heure peut varier de quelques minutes. Les rappels sont reprogrammés à chaque ouverture (3 j avant, jour J, +1/+3/+7 j) : sans ouverture de l'application pendant plus d'une semaine, ils s'arrêtent. Le réglage (activé, heure) est propre à l'appareil : hors sauvegarde et synchronisation. Non testé sur un vrai téléphone (Doze, économiseur de batterie constructeur).
- **Pas de sauvegarde automatique Android** (`allowBackup=false` + règles d'extraction vides) : vos données financières ne partent vers aucun cloud sans votre décision. Conséquence : **désinstaller l'application efface les données** ; faites une sauvegarde par fichier avant.
- **APK de debug** signé avec une clé de debug : suffisant pour une installation manuelle, **pas publiable sur le Play Store**.
- Le service worker est désactivé dans l'APK (les fichiers sont déjà embarqués ; une mise à jour de l'APK remplace tout).
- État de vérification : l'APK a été construit et inspecté (`aapt2`, `apksigner`), et le pont natif testé avec un faux `window.Capacitor` dans Chromium. **Il n'a pas été exécuté sur un appareil ni un émulateur** : testez sur votre téléphone (sauvegarde → partage, restauration, export CSV).

## Construire l'APK soi-même

Prérequis : Node.js ≥ 24, JDK 21, Android SDK avec `platforms;android-37.0` et `build-tools;37.0.0` (variable `ANDROID_HOME`), accès réseau à `dl.google.com`, `repo.maven.apache.org`, `services.gradle.org`.

```bash
# SDK (une fois) : outils en ligne de commande depuis https://developer.android.com/studio#command-line-tools-only
yes | sdkmanager --licenses
sdkmanager "platforms;android-37.0" "build-tools;37.0.0"

cd android
npm ci
npm run sync                      # copie les fichiers web (build-www.js) puis `cap sync android`
cd android && ./gradlew assembleDebug
# → android/android/app/build/outputs/apk/debug/app-debug.apk
```

Raccourci : `npm run apk:debug` dans `android/`. Alternative sans machine locale : GitHub → Actions → « APK Android (debug) » → *Run workflow* ; l'APK est téléchargeable dans les artefacts.

Si Maven Central répond `429 Too Many Requests`, relancez la commande après quelques minutes (les dépendances déjà téléchargées sont conservées).

### Organisation

- `android/build-www.js` : copie **uniquement** `index.html`, `lib.js`, `catalog.js`, `i18n.js`, `storage.js`, `crypto.js`, `drive.js`, `config.js`, `native.js`, `confidentialite.html`, `manifest.webmanifest` et les trois images dans `android/www/` (dossier ignoré par git). **Si vous ajoutez un fichier web à la racine, ajoutez-le à la liste `FILES`** ; un test (`test/android.test.js`) vérifie que chaque `<script src>` de `index.html` est embarqué.
- `native.js` (racine) : pont natif, inerte hors Capacitor.
- `android/android/` : projet Gradle généré par Capacitor (manifeste durci, icônes). `android/make-icons.py` régénère les icônes depuis `icon-512.png`.

## Mettre à jour l'application

1. Augmentez `versionCode` (entier, +1) et `versionName` dans `android/android/app/build.gradle`.
2. Reconstruisez l'APK (ci-dessus) et installez-le **par-dessus** l'ancien : les données sont conservées **à condition que la signature soit la même** (même clé de debug ou même clé de release). Une signature différente oblige à désinstaller d'abord (donc à perdre les données non sauvegardées).
3. La clé de debug est propre à chaque machine : un APK construit sur GitHub Actions n'a pas la même signature qu'un APK construit ailleurs. Choisissez **une** source de construction et gardez-la, ou passez à une clé de release.

## Signer une version « release »

La clé de release ne doit **jamais** être commitée (`*.jks` et `*.keystore` sont dans `.gitignore`). Générez-la hors du dépôt, sauvegardez-la en lieu sûr (sa perte empêche toute mise à jour) :

```bash
keytool -genkeypair -v -keystore ~/gns-budget-release.jks -alias gnsbudget \
  -keyalg RSA -keysize 4096 -validity 10000
```

Puis construisez et signez sans mettre de mot de passe dans un fichier du dépôt :

```bash
cd android/android
./gradlew assembleRelease            # produit app-release-unsigned.apk
$ANDROID_HOME/build-tools/37.0.0/zipalign -v -p 4 app/build/outputs/apk/release/app-release-unsigned.apk aligned.apk
$ANDROID_HOME/build-tools/37.0.0/apksigner sign --ks ~/gns-budget-release.jks --out gns-budget-release.apk aligned.apk
```

(`apksigner` demande le mot de passe au clavier.) Pour le Play Store, il faut un bundle `bundleRelease` et la signature Play App Signing, ce qui dépasse ce document.
