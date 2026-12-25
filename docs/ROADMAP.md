# Feuille de route — GNS Budget

Document de pilotage, mis à jour à chaque étape. Règles : une PR en brouillon par chantier, tests verts avant fusion, résumé de ce qui est **vérifié** et **non vérifié**, et accord explicite du propriétaire avant toute fusion.

Dernière mise à jour : 2026-12-25.

## Livré

| Phase | Contenu | PR |
|---|---|---|
| Base | Comptes banque / mobile money / espèces, soldes, devises par compte | #1 |
| Mise en ligne | Préparation GitHub Pages, nom, licence MIT | #2, #3 |
| 1 | Stockage local fiable (IndexedDB), migrations, tests automatiques | #4 |
| 2 | Sauvegarde chiffrée par phrase secrète, Google Drive | #5 |
| 3 | FR/EN, pays d'Afrique centrale, devises, tableau de bord, exports, première utilisation, style Apple | #6 |
| 4 | Opérations récurrentes, alertes, import de SMS, verrouillage par code | #7 |
| Drive | Identifiant client OAuth public activé | #8 |

## Chantiers en cours ou à planifier

Priorité : P1 = bloque la confiance dans le produit, P2 = important, P3 = souhaitable.

| # | Chantier | Prio | Qui | État | Critère de fin |
|---|---|---|---|---|---|
| 1 | **Contrôle du site en ligne** (adresse GitHub Pages) | P1 | Propriétaire | À faire | Le site s'ouvre et s'installe comme application |
| 2 | **Essai réel de Google Drive** (sauvegarde, restauration sur un autre appareil) | P1 | Propriétaire, puis correction par l'assistant | À faire | Aller-retour réussi avec un compte de test |
| 3 | Écran de consentement Google en « En production » | P1 | Propriétaire | À vérifier | Plus de limite de 100 testeurs |
| 4 | Réinitialiser le secret client exposé dans une conversation | P1 | Propriétaire | À faire | Nouveau secret, ancien invalidé (l'application n'en utilise aucun) |
| 5 | Relecture des banques et opérateurs par pays (RDC, Congo, Cameroun, Gabon) | P2 | Propriétaire (connaissance locale) | À faire | Listes validées dans `catalog.js` |
| 6 | Test de l'import de SMS sur de vrais messages (sans numéros ni noms) | P2 | Propriétaire fournit, assistant ajuste | À faire | Formats courants des opérateurs couverts par des tests |
| 7 | Test sur Safari/iPhone et téléphones Android d'entrée de gamme | P2 | Propriétaire | À faire | Aucune anomalie bloquante, installation PWA ok |
| 8 | Gestion des catégories personnalisées (renommer, supprimer) | P2 | Assistant | À planifier | Tests + migration |
| 9 | Langues locales : lingala, swahili, kikongo, ciluba | P3 | Assistant + relecteurs locuteurs | À planifier | Traductions relues par des locuteurs |
| 10 | Performance avec beaucoup de données (plusieurs années d'opérations) | P3 | Assistant | À planifier | Mesures et seuils documentés |
| 11 | Synchronisation entre appareils, budgets partagés | P3 | À décider | Hors périmètre actuel | Décision d'architecture (change le principe « données sur l'appareil ») |

## Risques suivis

| Risque | Mesure |
|---|---|
| Un seul mainteneur, pas de relecture humaine | Aucune fusion sans accord du propriétaire ; tests automatiques sur chaque PR |
| Données de l'utilisateur uniquement sur son appareil | Rappels de sauvegarde, sauvegarde Drive, export |
| Verrou par code non chiffrant | Documenté dans l'application et le README ; chiffrement via la phrase secrète des sauvegardes |
| Taux de change saisis par l'utilisateur | Avertissement visible si un taux manque ; aucun taux inventé |
| Listes d'opérateurs et formats de SMS qui évoluent | Relecture locale, tests sur messages réels |

## Questions ouvertes

- Titulaire du droit d'auteur dans la licence MIT (actuellement le nom du compte GitHub).
- Budget mensuel disponible pour faire vivre le projet (non bloquant tant que l'hébergement reste gratuit).
- Ordre des langues locales après le français et l'anglais.
