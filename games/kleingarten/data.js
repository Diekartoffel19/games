// Kleingartenkolonie: reine Tabellen, kein Verhalten. Läuft im Browser (window.KGData) und in node.
(function (root) {
  const D = {
    PW: 10, PH: 7, // Parzelle in Feldern; die Hecke liegt in Zeile PH

    SEASONS: [{ n: 'Frühling', e: '🌸' }, { n: 'Sommer', e: '☀️' }, { n: 'Herbst', e: '🍂' }, { n: 'Winter', e: '❄️' }],
    DOW: ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'],
    WEATHER: {
      sun: { n: 'Sonne', e: '☀️' }, cloud: { n: 'Wolken', e: '☁️' }, rain: { n: 'Regen', e: '🌧️' },
      heat: { n: 'Hitze', e: '🥵' }, frost: { n: 'Nachtfrost', e: '🥶' }, snow: { n: 'Schnee', e: '🌨️' }
    },

    // s: Jahreszeiten (0 = Frühling), d: Tage bis reif, y: Ertrag, re: Tage bis zur nächsten Ernte, root: Wühlmausfutter
    CROPS: {
      salat:     { n: 'Salat',     e: '🥬', s: [0, 2], d: 3, seed: 2,  sell: 7,  y: 1 },
      erdbeere:  { n: 'Erdbeere',  e: '🍓', s: [0, 1], d: 4, seed: 8,  sell: 6,  y: 2, re: 2 },
      kartoffel: { n: 'Kartoffel', e: '🥔', s: [0, 1], d: 5, seed: 4,  sell: 6,  y: 3, root: true },
      zwiebel:   { n: 'Zwiebel',   e: '🧅', s: [0],    d: 4, seed: 3,  sell: 10, y: 1, root: true },
      tomate:    { n: 'Tomate',    e: '🍅', s: [1],    d: 4, seed: 10, sell: 8,  y: 2, re: 2 },
      gurke:     { n: 'Gurke',     e: '🥒', s: [1],    d: 3, seed: 6,  sell: 5,  y: 2, re: 2 },
      paprika:   { n: 'Paprika',   e: '🫑', s: [1],    d: 5, seed: 12, sell: 14, y: 2, re: 2 },
      mais:      { n: 'Mais',      e: '🌽', s: [1, 2], d: 6, seed: 6,  sell: 22, y: 1 },
      moehre:    { n: 'Möhre',     e: '🥕', s: [1, 2], d: 4, seed: 3,  sell: 6,  y: 2, root: true },
      kuerbis:   { n: 'Kürbis',    e: '🎃', s: [2],    d: 6, seed: 15, sell: 50, y: 1 },
      brokkoli:  { n: 'Brokkoli',  e: '🥦', s: [2],    d: 5, seed: 6,  sell: 20, y: 1 },
      knoblauch: { n: 'Knoblauch', e: '🧄', s: [2, 3], d: 6, seed: 5,  sell: 18, y: 1, root: true, hardy: true }
    },

    // Ab Freundschaft 3 gilt der Vorteil (perk)
    NPCS: {
      krause:  { n: 'Herr Krause',  e: '👨‍💼', role: 'Vereinsvorstand',   perk: 'drückt beim Kontrollgang bei einem Verstoß ein Auge zu' },
      schmidt: { n: 'Frau Schmidt', e: '👵',   role: 'Parzelle 6',        perk: 'überhört deinen Lärm in der Ruhezeit' },
      willi:   { n: 'Opa Willi',    e: '👴',   role: 'seit 1974 dabei',   perk: 'schenkt dir jeden Montag Saatgut' },
      ayse:    { n: 'Ayşe',         e: '👩‍🍳', role: 'kocht alles ein',   perk: 'schenkt dir die Einmachgläser' },
      juergen: { n: 'Jürgen',       e: '🧔',   role: 'Grillwart',         perk: 'wirbt für deinen Stand: 15 % mehr Verkaufspreis' },
      lena:    { n: 'Lena',         e: '👩',   role: 'Imkerin',           perk: 'Bienen: +1 Ertrag bei mehrfach tragenden Pflanzen' }
    },

    // lvl gesetzt: Stufenausbau (braucht die Stufe davor), sonst einmalig
    UPG: [
      { id: 'can', lvl: 2, cost: 60, n: 'Gießkanne II', d: '20 Füllungen, gießt 3 Felder nebeneinander' },
      { id: 'compost', cost: 60, n: 'Kompost', d: 'Jeden Morgen 2 Dünger' },
      { id: 'barrel', cost: 80, n: 'Regentonne', d: 'Zweite Zapfstelle, läuft auch bei Dürre' },
      { id: 'shears', cost: 120, n: 'Elektro-Heckenschere', d: 'Stutzt die ganze Hecke auf einmal' },
      { id: 'laube', lvl: 2, cost: 150, n: 'Laube mit Küche', d: '140 Energie, Einmachen möglich' },
      { id: 'can', lvl: 3, cost: 200, n: 'Gießkanne III', d: '40 Füllungen, gießt 3×3 Felder' },
      { id: 'sprinkler', cost: 250, n: 'Rasensprenger', d: 'Gießt jeden Morgen 3×3 Felder in der Mitte' },
      { id: 'gh', cost: 350, n: 'Gewächshaus', d: '6 Beete ohne Frost und ohne Saison' },
      { id: 'laube', lvl: 3, cost: 400, n: 'Laube mit Schlafboden', d: '180 Energie' }
    ],

    // Feste Plätze auf der Parzelle
    FIX: { laube: [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]], tap: [[3, 0]], barrel: [[4, 0]], compost: [[9, 0]], sprinkler: [[5, 3]] },
    GH: [[7, 5], [8, 5], [9, 5], [7, 6], [8, 6], [9, 6]],

    RULES: [
      'Kontrollgang ist jeden Sonntagabend. Die erste Woche ist Probezeit.',
      'Hecke: kein Abschnitt höher als Stufe 3.',
      'Ordnung: höchstens 5 Unkräuter und Maulwurfshügel.',
      'Drittelregel: ein Drittel der Parzelle muss bepflanzt sein (im Winter ausgesetzt).',
      'Ruhezeit: täglich 13 bis 15 Uhr und sonntags ganztägig. Hacke und Schere sind dann Lärm, ab 3 Meldungen pro Woche gibt es Ärger.',
      'Drei Abmahnungen und die Pacht ist weg. Zum Jahreswechsel verfällt eine.',
      'Garten des Jahres wird am Ende des Herbstes, wer 100 Ansehen und keine Abmahnung hat.'
    ]
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = D; else root.KGData = D;
})(typeof window !== 'undefined' ? window : globalThis);
