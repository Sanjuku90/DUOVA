# DUOVA — Action ou Vérité en duo

Application web progressive (PWA) temps réel pour jouer à **Action ou Vérité** et **Tu préfères** à deux, avec messagerie privée chiffrée, photos, vocaux, vidéos, chronomètre, jokers et vie de couple (flamme, objectifs, dates clés…).

## Fonctionnalités
- **Messagerie temps réel** (SSE) : présence (*En ligne*, *écrit…*, *enregistre un vocal…*), réponses, réactions, photos plein écran, vocaux, capsules vidéo, médias à vue unique, galerie.
- **Jeu** : ambiances *Soft*, *Drôle*, *Couple*, *Hot*, *Soirée*, plus les modes *Surprise* et *Progressive* ; Action, Vérité et Tu préfères ; chrono (30/60/90 s), manches (6/10/16), jokers, gages et récapitulatif de fin de partie.
- **Vie de duo** : flamme quotidienne (paliers, boucliers), statistiques, dates clés avec compte à rebours, objectifs/cagnotte multi-devises, wishlist, quiz « Qui… », pile ou face et tirage au sort.
- **Confidentialité** : chiffrement de bout en bout AES-256-GCM (clé dans le fragment d'URL, jamais envoyée au serveur), verrouillage par PIN et biométrie, flou à la mise en arrière-plan, effacement d'urgence, notifications discrètes. Détails : [`docs/security-audit.md`](docs/security-audit.md).
- **Invitation par lien** : `?join=CODE` ou `/join/CODE`, et transfert multi-appareil par code temporaire chiffré, sans compte ni mot de passe.
- **PWA installable** (iOS et Android) avec notifications push.

## Développement local
```bash
npm install
npm start          # http://localhost:3000
npm run lint       # syntaxe serveur + vérifications statiques du client
npm test           # tests (le test serveur nécessite npm install)
```

## Configuration (variables d'environnement)
| Variable | Défaut | Rôle |
|---|---|---|
| `PORT` | `3000` | Port d'écoute |
| `DATA_DIR` | `./data` | Dossier de persistance (JSON) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | générées | Clés Web Push (générées et stockées dans `DATA_DIR` si absentes) |
| `VAPID_SUBJECT` | `mailto:contact@duova.app` | Contact Web Push |
| `ROOM_TTL_DAYS` | `180` | Purge d'un duo complet inactif depuis N jours (minimum 7) |
| `PENDING_ROOM_TTL_DAYS` | `30` | Purge d'un salon jamais rejoint par le partenaire |

Les salons purgés ne sont pas marqués « supprimés » : un appareil qui possède encore le duo en cache local peut le restaurer.

## Déploiement sur Render
`render.yaml` est prêt à l'emploi : **New + → Blueprint**, puis sélectionne le dépôt. Build `npm install`, démarrage `npm start`, health check `/healthz`, disque persistant monté sur `/var/data` (`DATA_DIR=/var/data`). Sur un plan gratuit sans disque, les données sont perdues à chaque redéploiement ou mise en veille.

## Structure
- `server.js` — API Express (salons, SSE, push, transfert), sécurité et persistance
- `index.html` — client complet (une seule page, script inline protégé par nonce CSP)
- `public/` — service worker, manifeste, icônes
- `scripts/check.mjs` — vérifications statiques ; `test/` — tests (`node --test`)
