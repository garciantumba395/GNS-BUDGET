# Activer la sauvegarde Google Drive

La sauvegarde Drive est masquée tant qu'aucun identifiant Google n'est configuré dans `config.js`.
L'identifiant client OAuth est **public** par conception (il n'est pas un secret) ; il peut être commité.

L'application demande une seule autorisation, `https://www.googleapis.com/auth/drive.appdata` : l'accès à son propre dossier caché.
Ce n'est pas une autorisation « sensible » ou « restreinte » pour Google, ce qui évite la procédure de vérification renforcée.

## Étapes (une seule fois, par le propriétaire du projet)

1. Ouvrir <https://console.cloud.google.com> et créer un projet, par exemple « GNS Budget ».
2. **APIs et services → Bibliothèque** : activer **Google Drive API**.
3. **APIs et services → Écran de consentement OAuth** :
   - type d'utilisateur : **Externe** ;
   - nom de l'application : **GNS Budget** ; e-mail d'assistance : votre adresse ;
   - domaine autorisé : `garciantumba395.github.io` ;
   - page d'accueil : `https://garciantumba395.github.io/GNS-BUDGET/` ;
   - règles de confidentialité : `https://garciantumba395.github.io/GNS-BUDGET/confidentialite.html` ;
   - **Accès aux données** : ajouter l'autorisation `.../auth/drive.appdata` ;
   - **Publier l'application** (état « En production »). Sans cela, seuls 100 testeurs listés peuvent se connecter et leur accès expire après 7 jours.
4. **APIs et services → Identifiants → Créer des identifiants → ID client OAuth** :
   - type : **Application Web** ;
   - **Origines JavaScript autorisées** : `https://garciantumba395.github.io` (et `http://localhost:8000` pour les essais locaux) ;
   - laisser vide les URI de redirection.
5. Copier l'ID client (`xxxx.apps.googleusercontent.com`) dans `config.js` :

   ```js
   window.GNS_CONFIG = { googleClientId: 'xxxx.apps.googleusercontent.com' };
   ```

   Ne copiez **jamais** le « secret client » (`GOCSPX-…`) du fichier JSON téléchargé : l'application n'en a pas besoin et il ne doit figurer nulle part dans le dépôt.
6. Fusionner la modification. Au premier clic sur « Sauvegarder sur Drive », Google affiche l'écran d'autorisation.

## Comment ça marche

- La connexion utilise Google Identity Services (jeton d'accès valable environ une heure, gardé en mémoire uniquement).
- La sauvegarde est un fichier unique, `gns-budget-sauvegarde.json`, dans le dossier d'application caché de l'utilisateur.
- Avec une phrase secrète, le contenu est chiffré dans le navigateur avant l'envoi.
- Après une première sauvegarde ou restauration dans la session, les modifications sont renvoyées automatiquement une vingtaine de secondes après le dernier changement, tant que la session Google n'a pas expiré.
- Protections : aucune sauvegarde d'un état vide ; une sauvegarde Drive existante n'est jamais remplacée au premier clic sans avertissement ; toute restauration peut être annulée.
