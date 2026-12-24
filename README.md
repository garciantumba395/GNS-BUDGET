# GNS Budget

Application web de suivi de budget : comptes bancaires et mobile money avec soldes,
revenus, dépenses, virements entre comptes, budgets par catégorie et historique sur 6 mois.

Ouvrir `index.html` dans un navigateur. Les données sont enregistrées dans le navigateur (localStorage).

## Devises

- Chaque compte a sa propre devise, **USD** ou **CDF**, choisie à sa création. Son solde et ses opérations restent dans cette devise.
- Les totaux (comptes, revenus, dépenses, historique) s'affichent dans la devise d'affichage choisie en haut de la page, avec le taux `1 USD = … CDF` (2 800 par défaut, à ajuster).
- Un virement entre comptes de devises différentes propose un champ « Montant reçu », prérempli au taux du jour et modifiable.
- Les budgets par catégorie sont exprimés dans la devise d'affichage ; ils ne sont pas convertis quand elle change.
- L'export CSV contient une colonne devise.

## Mise en ligne (GitHub Pages)

Le site est servi tel quel depuis la racine de la branche `main`, sans étape de build.

1. Sur GitHub : **Settings → Pages**.
2. **Source** : « Deploy from a branch », branche `main`, dossier `/ (root)`.
3. Après une à deux minutes, l'application est disponible sur `https://garciantumba395.github.io/GNS-BUDGET/`.

Chaque fusion dans `main` redéploie le site.

### Utilisation sur téléphone

L'application est une PWA : depuis Chrome ou Safari, « Ajouter à l'écran d'accueil » l'installe, et elle s'ouvre ensuite sans connexion.

### Sauvegarde des données

Les données sont enregistrées dans le navigateur de l'appareil. Les boutons **Sauvegarder** et **Restaurer** exportent et réimportent un fichier JSON ; ce fichier sert aussi à passer d'un appareil à un autre.

## Licence

Code publié sous licence [MIT](LICENSE) : vous pouvez l'utiliser, le modifier et le redistribuer librement, en conservant la mention de copyright. Les contributions sont les bienvenues via les issues et les pull requests.
