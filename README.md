# DUOVA — Action ou Vérité en duo

Application web progressive (PWA) temps réel pour jouer à **Action ou Vérité** et **Tu préfères** à deux, avec messagerie privée, photos, vocaux, chronomètre, jokers et statistiques de duo.

## Fonctionnalités
- **Messagerie temps réel** (SSE) avec indicateur de présence (*En ligne*, *écrit…*, *enregistre un vocal…*), réponses directes, réactions (double-tap ❤️ ou sélecteur), photos plein écran et lecteur vocal intégré.
- **Modes de jeu** : *Soft*, *Drôle*, *Couple*, *Hot*, *Soirée* et *Surprise*, avec **Action**, **Vérité** et **Tu préfères**, chronomètre optionnel, jokers, gages automatiques et récapitulatif de fin de partie.
- **Invitation par lien direct** : partage un lien `?join=CODE` (ou `/join/CODE`) pour rejoindre directement une partie en 1 clic, même après la saisie du pseudo.
- **PWA installable** sur iOS et Android + transfert multi-appareil par code temporaire sans compte ni mot de passe.

## Déploiement sur Render

Ce dépôt inclut un fichier `render.yaml` prêt à l’emploi :

1. Pousse ce dépôt sur GitHub.
2. Sur [Render](https://render.com), clique sur **New + → Blueprint** et sélectionne le dépôt (ou crée un **Web Service** Node).
3. Render utilisera automatiquement :
   - **Build Command** : `npm install`
   - **Start Command** : `npm start`
   - **Health Check Path** : `/healthz`

### Persistance sur Render
- Par défaut, les données sont stockées dans `./data`.
- Sur un plan gratuit Render, le système de fichiers local est réinitialisé lors des redéploiements ou mises en veille.
- Pour conserver définitivement les duos sur un plan payant Render, attache un **Persistent Disk** (ex. monté sur `/var/data`) et ajoute la variable d’environnement `DATA_DIR=/var/data`.

## Développement local
```bash
npm install
npm start
```
L’application tourne sur `http://localhost:3000`.
