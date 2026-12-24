# GNS-BUDGET

Application web de suivi de budget : comptes bancaires et mobile money avec soldes,
revenus, dépenses, virements entre comptes, budgets par catégorie et historique sur 6 mois.

Ouvrir `index.html` dans un navigateur. Les données sont enregistrées dans le navigateur (localStorage).

## Devises

- Chaque compte a sa propre devise, **USD** ou **CDF**, choisie à sa création. Son solde et ses opérations restent dans cette devise.
- Les totaux (comptes, revenus, dépenses, historique) s'affichent dans la devise d'affichage choisie en haut de la page, avec le taux `1 USD = … CDF` (2 800 par défaut, à ajuster).
- Un virement entre comptes de devises différentes propose un champ « Montant reçu », prérempli au taux du jour et modifiable.
- Les budgets par catégorie sont exprimés dans la devise d'affichage ; ils ne sont pas convertis quand elle change.
- L'export CSV contient une colonne devise.
