const RELATIONS = {
  couple: {
    label: 'Couple',
    desc: 'À deux, en amour',
    otherWord: 'ta moitié',
    piggyLabel: 'Tirelire projet',
    datesLabel: 'Retrouvailles',
    emoji: '♥',
    accent: '#c89b4b',
    levels: ['Étincelle', 'Complices', 'Fusion', 'Inséparables']
  },
  potes: {
    label: 'Meilleurs potes',
    desc: 'Complicité sans filtre',
    otherWord: 'ton pote',
    piggyLabel: 'Cagnotte sorties',
    datesLabel: 'Prochaine fois',
    emoji: '⚡',
    accent: '#e07a3d',
    levels: ['Potes', 'Vrais potes', 'Complices', 'Inséparables']
  },
  famille: {
    label: 'Frère / sœur',
    desc: 'Famille & racines',
    otherWord: 'ton proche',
    piggyLabel: 'Cagnotte famille',
    datesLabel: 'Prochaine réunion',
    emoji: '🌿',
    accent: '#4a9b6e',
    levels: ['Proches', 'Soudés', 'Complices', 'Inséparables']
  },
  colocs: {
    label: 'Colocs',
    desc: 'Vie commune & fous rires',
    otherWord: 'ton coloc',
    piggyLabel: 'Cagnotte coloc',
    datesLabel: 'Prochaine soirée',
    emoji: '🔑',
    accent: '#3b82c4',
    levels: ['Voisins', 'Bons colocs', 'Complices', 'Inséparables']
  },
  distance: {
    label: 'Amis à distance',
    desc: 'Proches malgré les km',
    otherWord: 'ton complice',
    piggyLabel: 'Cagnotte retrouvailles',
    datesLabel: 'Retrouvailles',
    emoji: '✈️',
    accent: '#6366f1',
    levels: ['Connectés', 'Fidèles', 'Complices', 'Inséparables']
  },
  decouverte: {
    label: 'On se découvre',
    desc: 'Nouvelle rencontre ou crush',
    otherWord: 'ton duo',
    piggyLabel: 'Cagnotte sorties',
    datesLabel: 'Prochain rendez-vous',
    emoji: '✨',
    accent: '#c96480',
    levels: ['Inconnus', 'Connaissances', 'Complices', 'Inséparables']
  }
};

const ALL_RELS = ['couple', 'potes', 'famille', 'colocs', 'distance', 'decouverte'];

const AMBIANCES = {
  leger: { label: 'Léger', desc: 'Détente & anecdotes' },
  profond: { label: 'Profond', desc: 'Vérités qui rapprochent' },
  fou: { label: 'Fou', desc: 'Absurde, défis & fous rires' },
  piquant: { label: 'Piquant', desc: 'Intime & audacieux' }
};

const ENTITY_TYPES = {
  flamme: { label: 'Flamme', emoji: '🔥', desc: 'Brille quand vous échangez' },
  plante: { label: 'Plante', emoji: '🌱', desc: 'Pousse au fil de vos confidences' },
  monstre: { label: 'Petit Monstre', emoji: '👾', desc: 'Adore vos défis et fous rires' }
};

const SEASON_THEMES = [
  'Saison 1 · On se dit tout',
  'Saison 2 · Zéro filtre',
  'Saison 3 · Cap ou pas cap',
  'Saison 4 · Mémoires vives',
  'Saison 5 · Sans limites'
];

const CARD_POOL = [
  // --- ACTIONS · LÉGER ---
  { id: 'al01', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Fais un compliment très précis et sincère à {autre}.' },
  { id: 'al02', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: ['photo'], text: 'Envoie une photo de ce que tu as juste devant toi.' },
  { id: 'al03', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: ['vocal'], text: 'Envoie un message vocal de 5 secondes pour souhaiter une belle journée à {autre}.' },
  { id: 'al04', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: ['photo'], text: 'Dessine quelque chose vite fait sur un papier et montre-le en photo à {autre}.' },
  { id: 'al05', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Donne trois qualités que tu apprécies vraiment chez {autre}.' },
  { id: 'al06', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: ['photo'], text: 'Prends une photo d’un coin de ta pièce qui te calme.' },
  { id: 'al07', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Écris un haïku ou poème de trois lignes sur la météo du jour.' },
  { id: 'al08', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: ['photo'], text: 'Envoie la dernière photo de paysage ou de nourriture dans ta galerie.' },
  { id: 'al09', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Décris ton humeur du moment uniquement avec le titre d’une chanson.' },
  { id: 'al10', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: ['photo'], text: 'Montre en photo ce que tu es en train de boire ou manger.' },
  { id: 'al11', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Fais une liste de 3 petits bonheurs simples de ta journée.' },
  { id: 'al12', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: [], duel: true, text: 'Duel chrono : cite 5 villes qui commencent par la première lettre du prénom de {autre}.' },
  { id: 'al13', type: 'action', rel: ALL_RELS, niveau: 'leger', tags: [], duel: true, text: 'Duel chrono : trouve 4 objets bleus autour de toi et liste-les le plus vite possible.' },
  { id: 'al14', type: 'action', rel: ['couple', 'decouverte'], niveau: 'leger', tags: [], text: 'Dis à {autre} une petite chose qui t’a fait penser à lui ou elle cette semaine.' },
  { id: 'al15', type: 'action', rel: ['potes', 'famille', 'colocs', 'distance'], niveau: 'leger', tags: [], text: 'Propose à {autre} un plan simple pour votre prochain moment ensemble.' },

  // --- ACTIONS · PROFOND ---
  { id: 'ap01', type: 'action', rel: ALL_RELS, niveau: 'profond', tags: ['perso'], text: 'Dis à {autre} quelque chose que tu admires chez lui ou elle ces derniers mois.' },
  { id: 'ap02', type: 'action', rel: ALL_RELS, niveau: 'profond', tags: ['vocal', 'perso'], text: 'Raconte en vocal un souvenir marquant que tu partages avec {autre}.' },
  { id: 'ap03', type: 'action', rel: ALL_RELS, niveau: 'profond', tags: [], text: 'Donne un titre de film à votre duo avec {autre} et explique pourquoi.' },
  { id: 'ap04', type: 'action', rel: ALL_RELS, niveau: 'profond', tags: [], text: 'Écris 3 choses que tu aimerais vivre ou accomplir avec {autre} cette année.' },
  { id: 'ap05', type: 'action', rel: ALL_RELS, niveau: 'profond', tags: ['perso'], text: 'Envoie un message de gratitude sincère de 2 phrases à {autre}.' },
  { id: 'ap06', type: 'action', rel: ALL_RELS, niveau: 'profond', tags: ['photo'], text: 'Envoie la plus belle photo d’un moment partagé ou d’un endroit qui rappelle {autre}.' },
  { id: 'ap07', type: 'action', rel: ['couple', 'decouverte'], niveau: 'profond', tags: ['perso'], text: 'Décris précisément ce qui t’a attiré chez {autre} au tout début.' },
  { id: 'ap08', type: 'action', rel: ['couple'], niveau: 'profond', tags: ['vocal', 'perso'], text: 'Chuchote un mot doux à {autre} dans un vocal de 5 secondes.' },
  { id: 'ap09', type: 'action', rel: ['couple'], niveau: 'profond', tags: ['perso'], text: 'Écris une note tendre de maximum 12 mots pour {autre}.' },
  { id: 'ap10', type: 'action', rel: ['potes', 'colocs', 'distance', 'decouverte'], niveau: 'profond', tags: ['perso'], text: 'Raconte à {autre} la première vraie impression que tu as eue le jour où vous vous êtes rencontrés.' },
  { id: 'ap11', type: 'action', rel: ['potes', 'famille', 'colocs', 'distance'], niveau: 'profond', tags: [], text: 'Décris la leçon la plus utile que tu aies apprise récemment et partage-la avec {autre}.' },
  { id: 'ap12', type: 'action', rel: ['famille'], niveau: 'profond', tags: ['perso'], text: 'Partage avec {autre} un souvenir de famille que tu gardes précieusement.' },

  // --- ACTIONS · FOU ---
  { id: 'af01', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: ['photo'], text: 'Envoie à {autre} un selfie avec la pire grimace possible.' },
  { id: 'af02', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: ['vocal'], text: 'Parle avec un accent totalement exagéré dans un vocal de 10 secondes.' },
  { id: 'af03', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: [], duel: true, text: 'Duel chrono : fais 12 squats ou 10 pompes le plus vite possible et valide !' },
  { id: 'af04', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: ['vocal'], text: 'Chante le refrain de ta chanson préférée en vocal sans retenue.' },
  { id: 'af05', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Décris ta semaine uniquement avec 5 emojis — {autre} doit deviner.' },
  { id: 'af06', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: ['photo'], text: 'Envoie le dernier meme ou image absurde de ta galerie.' },
  { id: 'af07', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: ['photo'], text: 'Prends une photo avec un objet insolite posé sur ta tête.' },
  { id: 'af08', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: ['vocal'], text: 'Fais une déclaration dramatique à ton frigo ou ta plante en vocal.' },
  { id: 'af09', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Écris une phrase de 8 mots les yeux fermés sans rien corriger pour {autre}.' },
  { id: 'af10', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Invente un slogan publicitaire totalement absurde sur {autre}.' },
  { id: 'af11', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: ['vocal'], text: 'Fais un bruitage de scène d’action pendant 5 secondes en vocal.' },
  { id: 'af12', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: ['photo'], text: 'Prends une photo d’un objet banal comme si c’était une œuvre d’art.' },
  { id: 'af13', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: [], duel: true, text: 'Duel chrono : écris le prénom de {autre} à l’envers 3 fois sans faute.' },
  { id: 'af14', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: [], duel: true, text: 'Duel chrono : envoie un message contenant 6 mots commençant par la même lettre.' },
  { id: 'af15', type: 'action', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Donne un surnom de DJ à {autre} et écris l’intro de son prochain concert.' },

  // --- ACTIONS · PIQUANT (COUPLE UNIQUEMENT) ---
  { id: 'ax01', type: 'action', rel: ['couple'], niveau: 'piquant', tags: ['vocal', 'perso'], text: 'Envoie à {autre} un vocal très lent et soufflé où tu décris comment tu aimerais le ou la déshabiller ce soir.' },
  { id: 'ax02', type: 'action', rel: ['couple'], niveau: 'piquant', tags: ['photo', 'perso'], text: 'Prends une photo suggestive d’une partie de ton corps (épaule, cou, hanche) pour {autre}.' },
  { id: 'ax03', type: 'action', rel: ['couple'], niveau: 'piquant', tags: ['perso'], text: 'Décris en 3 phrases un scénario très chaud que tu veux réaliser avec {autre}.' },
  { id: 'ax04', type: 'action', rel: ['couple'], niveau: 'piquant', tags: ['vocal', 'perso'], text: 'Envoie un vocal de 8 secondes en murmurant à {autre} ce qui te fait le plus frissonner.' },
  { id: 'ax05', type: 'action', rel: ['couple'], niveau: 'piquant', tags: ['perso'], text: 'Donne un ordre coquin précis que {autre} devra exécuter dès vos prochaines retrouvailles.' },
  { id: 'ax06', type: 'action', rel: ['couple'], niveau: 'piquant', tags: ['perso'], text: 'Décris à {autre} l’endroit précis où tu as envie d’être embrassé(e) longtemps.' },
  { id: 'ax07', type: 'action', rel: ['couple'], niveau: 'piquant', tags: ['perso'], text: 'Écris un message brûlant commençant par « Ce soir, dès que tu arrives… » pour {autre}.' },
  { id: 'ax08', type: 'action', rel: ['couple'], niveau: 'piquant', tags: ['perso'], text: 'Choisis un jeu de rôle sensuel et lance la première réplique à {autre}.' },

  // --- VÉRITÉS · LÉGER ---
  { id: 'vl01', type: 'verite', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Quelle est ta plus grande peur totalement irrationnelle ?' },
  { id: 'vl02', type: 'verite', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Quel petit moment de ta semaine t’a mis de super bonne humeur ?' },
  { id: 'vl03', type: 'verite', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Quelle chanson écoutes-tu en boucle en secret sans toujours l’assumer ?' },
  { id: 'vl04', type: 'verite', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Quel est le rêve le plus étrange dont tu te souviennes récemment ?' },
  { id: 'vl05', type: 'verite', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Quelle petite habitude chez toi te fait rire toi-même ?' },
  { id: 'vl06', type: 'verite', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Quel film ou série peux-tu revoir dix fois sans jamais te lasser ?' },
  { id: 'vl07', type: 'verite', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Si tu devais manger un seul plat toute ta vie, lequel choisirais-tu ?' },
  { id: 'vl08', type: 'verite', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Quelle compétence insolite aimerais-tu maîtriser cette année ?' },
  { id: 'vl09', type: 'verite', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Quel est ton meilleur souvenir de vacances ou de week-end ?' },
  { id: 'vl10', type: 'verite', rel: ALL_RELS, niveau: 'leger', tags: [], text: 'Quelle manie de {autre} te fait sourire à chaque fois ?' },

  // --- VÉRITÉS · PROFOND ---
  { id: 'vp01', type: 'verite', rel: ALL_RELS, niveau: 'profond', tags: ['perso'], text: 'Quel est le moment le plus marquant que tu aies vécu avec {autre} ?' },
  { id: 'vp02', type: 'verite', rel: ALL_RELS, niveau: 'profond', tags: ['perso'], text: 'Quelle qualité recherches-tu le plus chez les gens proches de toi ?' },
  { id: 'vp03', type: 'verite', rel: ALL_RELS, niveau: 'profond', tags: [], text: 'Quel endroit sur Terre te donne instantanément un sentiment de paix ?' },
  { id: 'vp04', type: 'verite', rel: ALL_RELS, niveau: 'profond', tags: ['perso'], text: 'Qu’est-ce qui te manque le plus de ton enfance ?' },
  { id: 'vp05', type: 'verite', rel: ALL_RELS, niveau: 'profond', tags: ['perso'], text: 'De quoi es-tu le plus fier ou fière dans ton parcours jusqu’ici ?' },
  { id: 'vp06', type: 'verite', rel: ALL_RELS, niveau: 'profond', tags: ['perso'], text: 'Y a-t-il une chose que tu n’as jamais osé dire à {autre} par pudeur ?' },
  { id: 'vp07', type: 'verite', rel: ALL_RELS, niveau: 'profond', tags: [], text: 'Quel voyage rêverais-tu de faire un jour avec {autre} ?' },
  { id: 'vp08', type: 'verite', rel: ['couple', 'decouverte'], niveau: 'profond', tags: ['perso'], text: 'Qu’est-ce qui te rassure ou te touche le plus chez {autre} ?' },
  { id: 'vp09', type: 'verite', rel: ['couple'], niveau: 'profond', tags: ['perso'], text: 'À quel moment de la journée penses-tu le plus souvent à {autre} ?' },
  { id: 'vp10', type: 'verite', rel: ['potes', 'colocs', 'distance'], niveau: 'profond', tags: ['perso'], text: 'Quel conseil que {autre} t’a donné (ou pourrait te donner) comptes-tu garder en tête ?' },
  { id: 'vp11', type: 'verite', rel: ['famille'], niveau: 'profond', tags: ['perso'], text: 'Quelle tradition ou valeur familiale aimerais-tu préserver à tout prix ?' },
  { id: 'vp12', type: 'verite', rel: ['colocs'], niveau: 'profond', tags: [], text: 'Quelle règle tacite rend notre vie ensemble vraiment agréable selon toi ?' },
  { id: 'vp13', type: 'verite', rel: ['distance'], niveau: 'profond', tags: ['perso'], text: 'Qu’est-ce qui te manque le plus quand on est loin l’un de l’autre ?' },
  { id: 'vp14', type: 'verite', rel: ['decouverte'], niveau: 'profond', tags: ['perso'], text: 'Qu’est-ce qui t’intrigue ou te surprend le plus chez {autre} pour l’instant ?' },

  // --- VÉRITÉS · FOU ---
  { id: 'vf01', type: 'verite', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Quel est ton pire souvenir de gêne en public ?' },
  { id: 'vf02', type: 'verite', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Quelle est la pire excuse que tu aies inventée pour annuler une sortie ?' },
  { id: 'vf03', type: 'verite', rel: ALL_RELS, niveau: 'fou', tags: ['perso'], text: 'Quel message regrettes-tu le plus d’avoir envoyé un jour ?' },
  { id: 'vf04', type: 'verite', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Quelle théorie absurde as-tu déjà crue quand tu étais enfant ?' },
  { id: 'vf05', type: 'verite', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Quel objet complètement inutile as-tu acheté sur un coup de tête ?' },
  { id: 'vf06', type: 'verite', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Quelle recherche dans ton historique serait la plus drôle à expliquer à {autre} ?' },
  { id: 'vf07', type: 'verite', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Quelle coupe de cheveux ou tenue du passé aimerais-tu effacer des albums ?' },
  { id: 'vf08', type: 'verite', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Quel mensonge complètement inutile as-tu déjà raconté sans raison ?' },
  { id: 'vf09', type: 'verite', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Quel surnom ridicule t’a-t-on déjà donné ?' },
  { id: 'vf10', type: 'verite', rel: ALL_RELS, niveau: 'fou', tags: [], text: 'Si ta vie était une sitcom, quel serait le gag récurrent sur toi ?' },

  // --- VÉRITÉS · PIQUANT (COUPLE UNIQUEMENT) ---
  { id: 'vx01', type: 'verite', rel: ['couple'], niveau: 'piquant', tags: ['perso'], text: 'Quel est ton fantasme que tu n’as encore jamais osé demander à {autre} ?' },
  { id: 'vx02', type: 'verite', rel: ['couple'], niveau: 'piquant', tags: ['perso'], text: 'Qu’est-ce qui fait monter ton désir le plus vite : la lenteur, l’audace, les mots ou la surprise ?' },
  { id: 'vx03', type: 'verite', rel: ['couple'], niveau: 'piquant', tags: ['perso'], text: 'Quel est l’endroit le plus risqué où tu rêves de le faire avec {autre} ?' },
  { id: 'vx04', type: 'verite', rel: ['couple'], niveau: 'piquant', tags: ['perso'], text: 'Quelle partie du corps de {autre} as-tu le plus envie d’embrasser maintenant ?' },
  { id: 'vx05', type: 'verite', rel: ['couple'], niveau: 'piquant', tags: ['perso'], text: 'Si {autre} te rejoignait dans 2 minutes, quel serait ton tout premier geste ?' },
  { id: 'vx06', type: 'verite', rel: ['couple'], niveau: 'piquant', tags: ['perso'], text: 'Quel souvenir chaud avec {autre} te fait encore rougir en pleine journée ?' },
  { id: 'vx07', type: 'verite', rel: ['couple'], niveau: 'piquant', tags: ['perso'], text: 'Quelle tenue chez {autre} te fait immédiatement perdre toute retenue ?' },

  // --- TU PRÉFÈRES · LÉGER ---
  { id: 'pl01', type: 'prefer', rel: ALL_RELS, niveau: 'leger', tags: [], q: 'Pour un dimanche idéal avec {autre} :', a: 'Matinée calme sans réveil ni programme', b: 'Balade matinale café à la main' },
  { id: 'pl02', type: 'prefer', rel: ALL_RELS, niveau: 'leger', tags: [], q: 'En voyage ensemble :', a: 'Tout planifier à la minute', b: 'Partir à l’improvisation totale' },
  { id: 'pl03', type: 'prefer', rel: ALL_RELS, niveau: 'leger', tags: [], q: 'Pour une soirée tranquille :', a: 'Cuisiner un bon plat maison', b: 'Commander et lancer un bon film' },
  { id: 'pl04', type: 'prefer', rel: ALL_RELS, niveau: 'leger', tags: [], q: 'Pour communiquer la journée :', a: 'De longs vocaux spontanés', b: 'Des petits messages rapides' },
  { id: 'pl05', type: 'prefer', rel: ALL_RELS, niveau: 'leger', tags: [], q: 'Comme super-pouvoir du quotidien :', a: 'Lire les pensées 5 minutes par jour', b: 'Mettre le temps sur pause 1 heure' },

  // --- TU PRÉFÈRES · PROFOND ---
  { id: 'pp01', type: 'prefer', rel: ALL_RELS, niveau: 'profond', tags: [], q: 'Pour fêter un grand moment avec {autre} :', a: 'Une cabane isolée en pleine nature', b: 'Un week-end dans une nouvelle ville' },
  { id: 'pp02', type: 'prefer', rel: ALL_RELS, niveau: 'profond', tags: [], q: 'Pour garder vos souvenirs :', a: 'Un album photo imprimé chaque année', b: 'Une boîte secrète de petits mots' },
  { id: 'pp03', type: 'prefer', rel: ALL_RELS, niveau: 'profond', tags: ['perso'], q: 'En cas de désaccord avec {autre} :', a: 'En parler à chaud tout de suite', b: 'Laisser retomber 20 minutes puis discuter' },
  { id: 'pp04', type: 'prefer', rel: ALL_RELS, niveau: 'profond', tags: [], q: 'Une attention qui compte le plus :', a: 'Un message inattendu au milieu de la journée', b: 'Du temps consacré sans téléphone le soir' },

  // --- TU PRÉFÈRES · FOU ---
  { id: 'pf01', type: 'prefer', rel: ALL_RELS, niveau: 'fou', tags: [], q: 'Contrainte absurde :', a: 'Avoir le hoquet avant chaque fou rire', b: 'Parler avec un accent aléatoire chaque lundi' },
  { id: 'pf02', type: 'prefer', rel: ALL_RELS, niveau: 'fou', tags: [], q: 'Sur une île déserte avec une seule chose :', a: 'Du wifi mais 1 % de batterie infini', b: 'Une enceinte qui joue une seule musique' },
  { id: 'pf03', type: 'prefer', rel: ALL_RELS, niveau: 'fou', tags: [], q: 'Si ton téléphone parlait devant {autre} :', a: 'Il lirait tes notes secrètes à voix haute', b: 'Il montrerait tes 5 dernières photos' },
  { id: 'pf04', type: 'prefer', rel: ALL_RELS, niveau: 'fou', tags: [], q: 'Défi ridicule :', a: 'Chanter tout ce que tu veux dire pendant 1h', b: 'Marcher en crabe jusqu’à la cuisine' },

  // --- TU PRÉFÈRES · PIQUANT (COUPLE UNIQUEMENT) ---
  { id: 'px01', type: 'prefer', rel: ['couple'], niveau: 'piquant', tags: ['perso'], q: 'Pour démarrer la nuit avec {autre} :', a: 'Préliminaires lents et torrides pendant 30 minutes', b: 'Passage direct et intense contre le mur' },
  { id: 'px02', type: 'prefer', rel: ['couple'], niveau: 'piquant', tags: ['perso'], q: 'Jeu de pouvoir :', a: 'Avoir les yeux bandés et subir chaque caresse', b: 'Mener le jeu et garder {autre} à ta merci' },
  { id: 'px03', type: 'prefer', rel: ['couple'], niveau: 'piquant', tags: ['perso'], q: 'Pour pimenter la journée :', a: 'Des messages et indices coquins toute la journée', b: 'Une surprise très chaude dès l’ouverture de la porte' },
  { id: 'px04', type: 'prefer', rel: ['couple'], niveau: 'piquant', tags: ['perso'], q: 'Sur le rythme :', a: 'Lenteur extrême qui fait monter le désir à bloc', b: 'Rythme effréné sans reprendre son souffle' }
];

const QUIZ_KNOW_ME = [
  { id: 'q01', rel: ALL_RELS, q: 'Un dimanche matin idéal, c’est plutôt :', opts: ['Grasse matinée absolue', 'Café & sortie tôt', 'Brunch improvisé'] },
  { id: 'q02', rel: ALL_RELS, q: 'En cas de gros stress, mon premier réflexe :', opts: ['M’isoler pour souffler', 'En parler tout de suite', 'M’occuper les mains'] },
  { id: 'q03', rel: ALL_RELS, q: 'Mon péché mignon tard le soir :', opts: ['Quelque chose de sucré', 'Un snack bien salé', 'Juste une tisane ou de l’eau'] },
  { id: 'q04', rel: ALL_RELS, q: 'En voyage, je suis plutôt :', opts: ['Planning millimétré', 'Au feeling complet', 'Un mix des deux'] },
  { id: 'q05', rel: ALL_RELS, q: 'Face à un film d’horreur :', opts: ['J’adore ça', 'Je regarde entre mes doigts', 'Jamais de la vie'] },
  { id: 'q06', rel: ALL_RELS, q: 'Ce qui me fait rire le plus vite :', opts: ['L’humour absurde', 'Une bonne vanne bien placée', 'Un fou rire contagieux'] },
  { id: 'q07', rel: ALL_RELS, q: 'Si je gagne une soirée libre sans contrainte :', opts: ['Dîner dehors entre proches', 'Canapé, plaid & série', 'Activité spontanée de nuit'] },
  { id: 'q08', rel: ALL_RELS, q: 'Mon rapport à la ponctualité :', opts: ['Toujours 10 min en avance', 'À l’heure pile', 'Souvent 5 min en retard'] },
  { id: 'q09', rel: ALL_RELS, q: 'Mon appli la plus ouverte de la journée :', opts: ['Messages / discussions', 'Vidéos / réseaux', 'Musique / podcasts'] },
  { id: 'q10', rel: ALL_RELS, q: 'Au restaurant, je commande :', opts: ['Mon plat valeur sûre', 'Le truc le plus original', 'Je demande conseil avant'] },
  { id: 'q11', rel: ['couple', 'decouverte'], q: 'L’attention qui me touche le plus :', opts: ['Un mot tendre inattendu', 'Un service rendu sans demander', 'Un moment collé sans écran'] },
  { id: 'q12', rel: ['potes', 'famille', 'colocs', 'distance'], q: 'Dans un groupe, mon rôle naturel :', opts: ['Celui qui organise', 'Celui qui met l’ambiance', 'L’observateur calme'] }
];

const MIRROR_AXES = [
  { id: 'm1', a: 'Organisé(e)', b: 'Chaotique' },
  { id: 'm2', a: 'Spontané(e)', b: 'Prévoyant(e)' },
  { id: 'm3', a: 'Calme', b: 'Explosif(ve)' },
  { id: 'm4', a: 'Rêveur(se)', b: 'Pragmatique' },
  { id: 'm5', a: 'Livre ouvert', b: 'Mystérieux(se)' }
];

const BLACK_CARDS = [
  { id: 'bc01', rel: ALL_RELS, q: 'Quelle vérité sur ce que tu ressens ces derniers temps n’as-tu pas encore trouvée le bon moment pour dire à {autre} ?' },
  { id: 'bc02', rel: ALL_RELS, q: 'Y a-t-il un malentendu ou une blessure passée entre nous dont tu voudrais qu’on reparle doucement aujourd’hui ?' },
  { id: 'bc03', rel: ALL_RELS, q: 'De quoi as-tu secrètement le plus besoin de la part de {autre} dans les semaines à venir ?' },
  { id: 'bc04', rel: ['couple', 'decouverte'], q: 'Quelle peur concernant notre avenir à deux n’as-tu jamais osé formuler à voix haute ?' },
  { id: 'bc05', rel: ['potes', 'distance', 'colocs', 'famille'], q: 'Qu’est-ce qui pourrait éloigner notre lien si on n’y fait pas attention, et comment on l’évite ?' }
];

const IRL_QUESTS = [
  { id: 'iq01', tags: ['photo'], title: 'Chasse au bleu', text: 'Chacun prend en photo la chose la plus bleue dans sa rue ou autour de soi — {autre} devra deviner où c’est.' },
  { id: 'iq02', tags: ['photo'], title: 'Même geste, même heure', text: 'Quête synchrone : prenez tous les deux un selfie en faisant le signe V (ou une grimace) au même moment.' },
  { id: 'iq03', tags: ['photo'], title: 'Vue de ma fenêtre', text: 'Prends une photo du ciel ou de la rue juste devant chez toi maintenant et comparez vos horizons.' },
  { id: 'iq04', tags: [], title: 'Message dans la vraie vie', text: 'Note un petit mot secret pour {autre} dans ton téléphone ou sur papier et montre la preuve quand tu as fini.' },
  { id: 'iq05', tags: ['photo'], title: 'Objet fétiche', text: 'Prends en photo l’objet le plus proche qui raconte quelque chose sur toi et explique pourquoi en 1 phrase.' }
];

const GAGES = [
  'Gage : envoie un vocal de 5 secondes pour te faire pardonner.',
  'Gage : fais un compliment sincère et précis dès maintenant.',
  'Gage : envoie un selfie grimace ou souris avec un objet drôle.',
  'Gage : offre un point bonus moral en écrivant une mini-note.',
  'Gage : décris ta prochaine envie de sortie en une phrase.'
];
