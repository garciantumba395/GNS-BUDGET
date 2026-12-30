# GNS Budget

Application web de suivi de budget, en français et en anglais : comptes bancaires, mobile money, espèces
et autres sources de revenus, dépenses, virements, budgets par catégorie, tableau de bord interactif et exports.
Les données restent sur l'appareil de l'utilisateur (voir `confidentialite.html`).

Ouvrir `index.html` dans un navigateur, ou installer l'application depuis le site (PWA).

## Fonctions

| Fonction | Détail |
|---|---|
| Première utilisation | Assistant : nom, date de naissance, puis sources d'argent (banque, mobile money, espèces, autre source de revenus) avec leur montant. Tout est cumulé. Possibilité de restaurer une sauvegarde à la place. |
| Tableau de bord | Total cumulé de tous les comptes (par devise et par type de source), anneau « où est passé l'argent » par catégorie ou par compte, revenus/dépenses mensuels, plus grosses dépenses. Période 1, 3 ou 12 mois ; un clic sur une catégorie filtre la liste des opérations. |
| Navigation | Menu à 6 sections : Accueil, Opérations, Comptes, Dettes, Budgets, Réglages (barre en bas sur téléphone, onglets sur ordinateur) ; le bouton Retour du navigateur fonctionne. |
| Export des dépenses | Détail des dépenses (CSV), résumé par catégorie ou par compte (CSV), quatre documents PDF mis en page (rapport financier, relevé des opérations, dépenses par catégorie, dépenses par compte) avec le logo, le titre, la période, la date d'établissement et la pagination (composés sur l'appareil ; dans l'APK, le PDF est généré puis partagé). Les cellules de texte sont neutralisées contre l'injection de formules Excel. Quand un document convertit des devises, un encadré **« Taux de change utilisés »** indique chaque taux appliqué (ex. 1 USD = 2 350 CDF), son origine (en ligne ou saisi à la main) et la date et la source des taux en ligne. |
| Budget mensuel global | Onglet « Budgets » : un plafond unique pour toutes les dépenses du mois, avec barre de progression, alerte sur le tableau de bord (à 80 % puis en cas de dépassement) et comparaison avec la somme des budgets par catégorie. « Budget restant » (tableau de bord et rapport PDF) utilise le budget global s'il existe, sinon la somme des budgets par catégorie. |
| Dépenses personnalisées | Si la dépense n'est pas dans la liste, « Autre dépense… » permet d'écrire son nom ; elle rejoint ensuite la liste, les budgets et le tableau de bord. Dans Réglages › Catégories de dépenses, on peut la renommer (opérations, budget et récurrences suivent) ou la supprimer (ses opérations passent dans « Autres », après confirmation). |
| Langues | Français et anglais (langue du navigateur au départ, modifiable). Pour ajouter une langue : voir `i18n.js`. |
| Pays | RD Congo, Congo-Brazzaville, Cameroun, Gabon : banques, opérateurs mobile money et devises proposés selon le pays (voir `catalog.js`). Les listes sont à vérifier et à compléter. |
| Opérations récurrentes | Loyer, salaire, abonnement : chaque échéance (mensuelle ou hebdomadaire) est ajoutée automatiquement, et rattrapée si l'application n'a pas été ouverte (60 échéances au plus par passage). Les opérations générées portent le signe ↻ ; supprimer la règle conserve l'historique. |
| Alertes | Budget de catégorie à 80 % puis dépassé, et solde de compte sous un seuil choisi, affichés en haut du tableau de bord. |
| Import de SMS d'opérateurs | Collez un ou plusieurs SMS **Equity BCDC, M-Pesa, Orange Money, Airtel Money** (ou, dans l'APK, **partagez-les** depuis Messages vers GNS Budget) : l'application lit montant, frais, date, référence et solde **sur l'appareil**, vous les montre, puis enregistre seulement ce que vous cochez. Les paiements refusés et les messages d'information sont ignorés, un SMS déjà importé n'est jamais enregistré deux fois, les frais deviennent une dépense séparée et le solde du SMS est comparé au solde de l'application. Un format inconnu n'est jamais deviné. Aucune permission SMS n'est demandée. |
| Dettes et prêts | Onglet « Dettes » : qui vous doit de l'argent et à qui vous en devez. Une **fiche par personne** (solde net), devise par dette, **échéance** avec rappel sur le tableau de bord (en retard / dans 7 jours), **remboursements partiels** et **intérêt simple** facultatif (une fois, par mois ou par an). Registre séparé : il ne modifie jamais vos soldes. **Notifications de rappel** dans l'APK Android (3 jours avant, le jour J, puis +1/+3/+7 jours si non soldée, à l'heure choisie ; réglage propre à l'appareil). Inclus dans les sauvegardes, la synchronisation et un encadré du rapport PDF financier. |
| Synchronisation entre mes appareils | Réglages → « Synchroniser mes appareils » : deux appareils à vous s'appairent en échangeant **deux codes en personne** (QR scanné à la caméra, ou texte collé), puis se passent leurs données **directement**, chiffrées de bout en bout (WebRTC), **sans serveur** qui les garde. Fusion à trois voies : ajouts, modifications et **suppressions** des deux côtés sont combinés, sans doublon ; un code de contrôle à 4 chiffres confirme que c'est bien votre appareil, et « Annuler la synchronisation » remet l'état d'avant. Les deux appareils doivent être allumés en même temps, de préférence sur le même Wi-Fi (option « réseaux différents » via un serveur STUN public qui ne voit que l'adresse IP). Conseil : appairer d'abord un appareil **neuf**. |
| Verrouillage par code | Code de 4 à 8 chiffres demandé à l'ouverture et après une minute d'absence (empreinte PBKDF2 salée, jamais le code). Il écarte les regards indiscrets mais ne chiffre pas les données : pour cela, utilisez la phrase secrète des sauvegardes. Après 5 essais ratés, attente croissante, conservée même si la page est rechargée ; « code oublié » efface les données de l'appareil, uniquement après saisie du mot EFFACER (ERASE en anglais) : faites une sauvegarde avant. |
| Sauvegarde | Fichier ou Google Drive, avec chiffrement facultatif par phrase secrète. |

## Devises

- Devises gérées : **USD, EUR, CDF, XAF**. Chaque compte a sa propre devise, choisie à sa création ; son solde et ses opérations restent dans cette devise.
- Les totaux s'affichent dans la devise choisie dans les Réglages. Les taux (« 1 USD = … ») se **saisissent à la main** ou s'**actualisent en ligne** (bouton « Actualiser en ligne », ou automatiquement quand l'appareil est connecté, au plus toutes les 12 h ; option désactivable). Taux indicatifs du marché (open.er-api.com, repli sur currency-api.pages.dev puis cdn.jsdelivr.net), qui peuvent différer de ceux d'une banque ou d'un opérateur mobile money. Un taux saisi à la main n'est **jamais** remplacé par l'actualisation automatique (seul le bouton le remplace). La requête ne contient aucune donnée de l'application. Tant qu'un taux manque, un avertissement s'affiche et les totaux ne sont pas calculés.
- Le franc CFA (XAF) se déduit de l'euro par la parité fixe 1 EUR = 655,957 XAF : un seul des deux taux suffit.
- Un virement entre comptes de devises différentes propose un champ « Montant reçu », prérempli au taux saisi et modifiable.
- Les budgets par catégorie et le **budget mensuel global** sont exprimés dans la devise d'affichage ; ils ne sont pas convertis quand elle change.

## Mise en ligne (GitHub Pages)

Le site est servi tel quel depuis la racine de la branche `main`, sans étape de build.

1. Sur GitHub : **Settings → Pages**.
2. **Source** : « Deploy from a branch », branche `main`, dossier `/ (root)`.
3. Après une à deux minutes, l'application est disponible sur `https://garciantumba395.github.io/GNS-BUDGET/`.

Chaque fusion dans `main` redéploie le site.

### Utilisation sur téléphone

L'application est une PWA : depuis Chrome ou Safari, « Ajouter à l'écran d'accueil » l'installe, et elle s'ouvre ensuite sans connexion.

### Sauvegarde des données

Trois façons de garder ses données : un fichier JSON, un fichier chiffré par phrase secrète, ou le dossier caché de l'application dans Google Drive (voir [docs/GOOGLE-DRIVE.md](docs/GOOGLE-DRIVE.md) pour l'activer). Toute restauration peut être annulée.


Les données sont enregistrées dans le navigateur de l'appareil. Les boutons **Sauvegarder** et **Restaurer** exportent et réimportent un fichier JSON ; ce fichier sert aussi à passer d'un appareil à un autre.

## Licence

Code publié sous licence [MIT](LICENSE) : vous pouvez l'utiliser, le modifier et le redistribuer librement, en conservant la mention de copyright. Les contributions sont les bienvenues via les issues et les pull requests.

## Développement

| Fichier | Rôle |
|---|---|
| `index.html` | Interface et affichage |
| `lib.js` | Logique pure : soldes, conversions, analyses de dépenses, CSV, validation, migrations, format de sauvegarde |
| `i18n.js` | Textes de l'interface (français, anglais) |
| `catalog.js` | Pays, devises, banques et opérateurs mobile money par pays |
| `storage.js` | Stockage local : IndexedDB, avec repli sur localStorage puis sur la mémoire |
| `crypto.js` | Chiffrement des sauvegardes par phrase secrète (PBKDF2 + AES-GCM) |
| `drive.js` | Client Google Drive limité au dossier caché de l'application |
| `config.js` | Configuration publique (identifiant Google) |
| `confidentialite.html` | Politique de confidentialité (FR/EN) |
| `sw.js`, `manifest.webmanifest` | Installation sur téléphone et mode hors ligne |
| `test/` | Tests unitaires (`lib.test.js`) et tests de bout en bout dans un navigateur (`e2e.test.js`) |

```bash
npm install
npx playwright install chromium
npm test
```

Les tests tournent aussi sur GitHub à chaque pull request (`.github/workflows/test.yml`).

### Format des données et migrations

Les données enregistrées portent un numéro de version (`SCHEMA` dans `lib.js`). Pour changer leur format :

1. incrémenter `SCHEMA` ;
2. ajouter dans `MIGRATIONS` la fonction qui convertit la version précédente (clé = version de départ) ;
3. ajouter un test dans `test/lib.test.js` avec des données de l'ancienne version.

Les anciennes données et les anciens fichiers de sauvegarde sont migrés automatiquement. Des données plus récentes que l'application sont refusées au lieu d'être écrasées. Si le stockage du navigateur est indisponible, l'application l'indique dans le bandeau du haut.
