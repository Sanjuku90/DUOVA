# Action ou Vérité — V4 (chat, séries, sécurisé)

## Principe
Plus de points. Chaque duo a sa conversation et sa **série** (jours d'affilée). Un jour compte quand les **deux** partenaires ont validé un tour avant minuit (fuseau du créateur du duo). Un jour manqué remet la série à zéro ; le record est conservé.

## Dans le chat
- Messages en temps réel, séparateurs de jours, heures.
- Bouton **Jouer** : la partie se déroule dans la conversation (défis et questions en cartes, validations dans le fil).
- Défi : validé par le partenaire. Question : validée dès la réponse donnée.
- `/action texte` et `/verite texte` ajoutent une carte à la pioche du duo.
- Invitation : lien ou code à 5 caractères.
- **Photos** : bouton `+`, image réduite (1280 px max) puis stockée dans un bucket privé, visible des deux membres seulement.
- **Notifications** : titre `(n)` et notification système quand l'onglet est en arrière-plan (à activer dans *Compte et notifications*).
- **Compte** : *Sécuriser avec cet e-mail* (le compte anonyme devient permanent) et *Retrouver mon compte par e-mail* (lien magique) sur un autre appareil.
- **Mode démo** : bouton *Essayer en démo* ; Léa, un partenaire simulé, joue et valide. Rien n'est enregistré.

## Mise en route
1. Créer un projet Supabase.
2. **Authentication > Providers : activer « Allow anonymous sign-ins »** (comptes invisibles, sans inscription).
3. Exécuter `supabase-setup.sql` dans le SQL Editor.
4. Pour la récupération par e-mail : *Authentication > URL Configuration*, renseigner l'adresse où le site est hébergé (Site URL).
5. Dans `index.html`, renseigner `const DEF={url:'',key:''}` (URL + clé **anon / publishable**, jamais `service_role`), ou saisir ces valeurs à la première ouverture.
6. Héberger le dossier `aov` (site statique) ou ouvrir `index.html`.

## Sécurité (nouveau en V4)
- Chaque joueur a une identité Supabase (anonyme) ; la conversation n'est lisible et modifiable que par les 2 membres du duo (RLS).
- Rejoindre passe par la fonction `aov_join` : 2 membres maximum, liste des membres non modifiable par le client.
- Les duos créés avec la V3 ne sont plus accessibles : en créer de nouveaux.

## Limites
- Un compte anonyme est lié à l'appareil/navigateur : vider les données du navigateur fait perdre l'accès au duo (ajouter email ou lien magique pour la récupération).
- L'état d'un duo est un document unique (100 derniers messages) : adapté à un duo, pas à un grand volume. Les notifications fonctionnent onglet ouvert ou en arrière-plan ; une vraie notification push app fermée demande en plus un service worker, des clés VAPID et une Edge Function (non inclus).
