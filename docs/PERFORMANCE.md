# Performance avec beaucoup de données

Objectif : rester fluide sur un téléphone Android d'entrée de gamme, même avec des années d'historique.

## Méthode

- **Jeux de données** : `test/perf-tools/gen.js` (générateur déterministe) produit 1 000, 10 000 et 50 000 opérations réparties sur 5 ans,
  6 comptes (USD, CDF, EUR, XAF ; banque, mobile money, espèces), 11 catégories (dont 3 personnalisées), revenus, dépenses et virements (certains entre devises).
  Fichiers de sauvegarde de 0,1 / 1,1 / 5,5 Mo.
- **Banc** : `test/perf-tools/bench.js` (Playwright + Chromium, hors `npm test`). Les données sont injectées par la restauration d'un fichier via `#rstf`
  (donc stockées dans IndexedDB comme chez un vrai utilisateur). Ralentissement du processeur par CDP `Emulation.setCPUThrottlingRate` ×4 puis ×6.
  Commande : `NODE_PATH=/usr/local/lib/node_modules_global node test/perf-tools/bench.js [1000 10000 50000] [--cpu=4,6] [--runs=5]`.
- **Valeurs** : médiane de 5 essais par mesure ; pour le tableau ci-dessous, médiane de plusieurs passages complets (2 avant, 3 après).
- **Ce que mesure chaque ligne**
  - *Chargement* : de `goto` jusqu'à l'affichage des totaux, données déjà dans IndexedDB (rechargement de la page).
  - *Rendu complet* : `render()` synchrone (soldes, tuiles, liste, budgets, graphiques) ; *jusqu'à l'image* : idem + mise en page et peinture (2 `requestAnimationFrame`).
  - *Changement de mois* : clic sur « mois précédent » jusqu'à l'image affichée, dans le mois le plus chargé (902 opérations pour 50 000 sur 5 ans).
  - *Ajout* : soumission du formulaire, écriture IndexedDB terminée, jusqu'à l'image.
  - *Export CSV* : export « dépenses détaillées » sur 12 mois.
  - *Restauration* : de la sélection du fichier à la fin de l'écriture et de l'affichage.
  - *Chiffrement / déchiffrement* : sauvegarde avec phrase secrète (PBKDF2 600 000 itérations + AES-GCM).
  - *Mémoire* : tas JavaScript après chargement (ordre de grandeur, très variable d'un passage à l'autre).

## Résultats (CPU ×4 ; entre parenthèses, ×6) — avant → après, en millisecondes

| Mesure | 1 000 op. | 10 000 op. | 50 000 op. |
|---|---|---|---|
| Chargement | 540 → 308 (451 → 449) | 910 → 512 (766 → 697) | **3 150 → 702** (3 987 → 1 196) |
| Rendu complet (synchrone) | 36 → 26 | 133 → 45 | **520 → 49** (718 → 76) |
| Rendu jusqu'à l'image | 120 → 81 | 233 → 115 | **867 → 117** (1 091 → 188) |
| Changement de mois | 101 → 87 | 217 → 117 | **840 → 134** (1 158 → 188) |
| Ajout d'une opération | 115 → 100 | 226 → 133 | **711 → 143** (919 → 184) |
| Export CSV (12 mois) | 12 → 6 | 28 → 25 | 196 → 117 (221 → 174) |
| Restauration d'une sauvegarde | 342 → 156 | 1 104 → 291 | **4 288 → 949** (8 536 → 1 392) |
| Sauvegarde non chiffrée | 35 → 33 | 33 → 35 | 163 → 134 |
| Chiffrement | 216 → 136 | 331 → 230 | **2 702 → 682** (3 181 → 950) |
| Déchiffrement | 185 → 125 | 551 → 238 | **3 119 → 557** (3 643 → 931) |
| Mémoire (tas JS) | 5,5 Mo → 5,6 Mo | 8,5 → 9,1 Mo | 21,7 → 23,5 Mo |

Les écarts d'un passage à l'autre atteignent ±30 % sur cette machine : seuls les ordres de grandeur comptent (1 000 opérations : tout était déjà sous 200 ms ; rien n'a été « optimisé » pour ce cas, les petites différences sont du bruit).

## Goulots trouvés et corrections

1. **Recalcul complet à chaque affichage** (`lib.js`). Chaque `render()` reparcourait toutes les opérations une vingtaine de fois
   (solde de chaque compte, totaux, répartition, alertes, 12 mois d'histogramme, plus grosses dépenses…) : 520 ms synchrones à 50 000 opérations.
   → Un **index mémorisé par tableau** (`txIndex`) : opérations groupées par mois, sommes par (type, compte, catégorie) et variation de chaque compte.
   Il est complété seulement des opérations ajoutées en fin de tableau (`st.tx.push`) ; un tableau remplacé (suppression, restauration) est réindexé une fois.
   Nouvelles fonctions : `monthTx`, `monthTotal`, `topExpenses` ; `flow`, `balance`, `breakdown`, `alerts` utilisent l'index (mêmes signatures, mêmes résultats).
   *Contrat* : on ne modifie pas une opération déjà présente dans le tableau (l'application ne fait qu'ajouter, supprimer ou remplacer le tableau).
2. **Liste du mois dessinée en entier** (`index.html`) : jusqu'à 900 lignes (6 000 nœuds DOM) à 50 000 opérations. → Rendu **par lots de 100** avec un bouton « Afficher plus (n restantes) ».
   Le lot revient à 100 quand on change de mois ou de filtre.
3. **Écriture / lecture IndexedDB une opération à la fois** (`storage.js`) : 50 000 `put` coûtaient ~4 s et un `getAll` de 50 000 enregistrements ~2 s sur téléphone simulé
   (mesure isolée : 4 271 ms contre 97 ms pour des lots de 1 000). → Les opérations sont stockées **par mois** (un enregistrement `txc:AAAA-MM` dans le magasin `meta`) ;
   ajout et suppression ne réécrivent que le lot du mois concerné. Pas de changement de version IndexedDB (un onglet resté sur l'ancienne version ne bloque donc pas l'ouverture).
   Les données existantes sont migrées au premier chargement puis l'ancien magasin `tx` est vidé, dans une seule transaction.
4. **Base64 caractère par caractère** (`crypto.js`) : encodage/décodage de 10 Mo très lent. → Traitement par blocs de 32 Ko. Format des sauvegardes chiffrées inchangé.

## Ce qui reste lent (mesuré, non corrigé)

- **Chiffrement / déchiffrement** : ~0,55 à 0,95 s à 50 000 opérations ; le plancher (~0,13 s même à 1 000 opérations) est la dérivation de clé PBKDF2 (600 000 itérations),
  volontairement coûteuse pour la sécurité : à ne pas réduire.
- **Chargement à 50 000 opérations** : 0,7 s (×4) mais 1,2 s (×6). Reste : lecture IndexedDB, validation de chaque opération (`migrate`), construction de l'index.
- **Restauration à 50 000 opérations** : ~1 à 1,4 s (copie d'annulation de 5 Mo dans IndexedDB, validation, écriture).
- **Export CSV** à 50 000 opérations : ~120 à 170 ms (tri avec `localeCompare` sur ~10 000 lignes).
- Au-delà de 50 000 opérations, la mémoire (20 à 25 Mo de tas) et la copie d'annulation grossissent linéairement.

## Limites de ces mesures

- Ordinateur de développement dont on ralentit le processeur : le ralentissement CPU **n'imite pas** la mémoire lente, le stockage flash lent ni le ramasse-miettes d'un vrai téléphone d'entrée de gamme. **Jamais testé sur un vrai téléphone.**
- Le chiffrement (PBKDF2, natif) n'est presque pas ralenti par le ralentissement CPU : sur un vrai téléphone, il sera plus lent que ces chiffres.
- Un seul navigateur (Chromium), un seul profil de données généré (pas de vraies habitudes de saisie), mesures non isolées d'un bruit de fond de ±30 %.
- Les mesures d'interface ne sont **pas** dans la CI (trop variables). La CI contrôle seulement `test/perf.test.js` : seuils très larges sur `lib.js` (50 000 opérations : soldes, totaux, répartition en < 500 ms ;
  mesuré ≈ 50 ms sur machine de test), et `test/storage.test.js` (fonctionnel : lots mensuels, migration depuis l'ancienne disposition).

## Cohabitation avec la synchronisation entre onglets

Le stockage par mois (`txc:AAAA-MM`) coexiste avec `store.transform`, `saveCfg` (fusion clé par clé) et la notification entre onglets :
- `put` et `del` lisent, modifient et écrivent un ou deux lots dans **une seule transaction** ;
- si un autre onglet a déplacé l'opération de mois entre-temps (information périmée), `del` cherche l'opération dans tous les lots et `put` retire toute autre copie : aucune opération supprimée ne réapparaît, aucun doublon ne reste stocké (test « deux onglets » dans `test/storage.test.js`) ;
- `transform` lit tous les lots dans la même transaction que la configuration ;
- les chiffres du tableau ci-dessus ont été mesurés avant cette réintégration ; `test/perf.test.js` (seuils larges) passe sur le code intégré, mais le banc complet n'a pas été relancé.
