// Selbsttest: node games/kleingarten/test.js
// Ein einfacher Bot spielt zwei Gartenjahre. Geprüft werden Regeln, Invarianten und dass ordentliches Spiel nicht in der Kündigung endet.
const assert = require('assert');
const D = require('./data.js'), S = require('./sim.js');
const { PW, PH, CROPS, UPG } = D;

function bestCrop(s, t) { // lohnendste Saat für die restliche Saison
  let best = null, bp = -1e9;
  for (const id in CROPS) {
    const C = CROPS[id];
    if (!S.inSeason(s, id, t)) continue;
    if (!t.gh && !C.hardy && (s.weather === 'frost' || s.forecast === 'frost')) continue; // Wetterbericht lesen
    let left = 6 - S.dow(s); // Tage bis Saisonende
    if (t.gh) left = 99; else if (C.s.includes((S.season(s) + 1) % 4)) left += 7;
    const n = C.d > left ? 0 : 1 + (C.re ? Math.floor((left - C.d) / C.re) : 0);
    const p = n * C.y * C.sell - C.seed;
    if (p > bp && (s.seeds[id] > 0 || s.money >= C.seed)) { bp = p; best = id; }
  }
  return bp > 0 || S.planted(s) < S.needBeds(s) ? best : null;
}

function botDay(s) {
  const each = f => { for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) { const t = s.tiles[y * PW + x]; if (t.t !== 'fix') f(t, x, y); } };
  for (const id in s.npc) S.deliver(s, id);
  if (S.festToday(s)) for (const id in CROPS) S.donate(s, id, 99);
  each((t, x, y) => { if (t.crop && t.crop.pest) S.act(s, 'hand', x, y); });
  each((t, x, y) => { if (t.crop && S.ripe(t.crop)) S.act(s, 'hand', x, y); });
  each((t, x, y) => { if (t.w) S.act(s, 'hand', x, y); });
  for (const id in s.npc) S.deliver(s, id);
  for (const id in CROPS) { S.sell(s, id, s.inv[id]); S.sell(s, id, s.jars[id], true); }
  if (S.dow(s) !== 6) {
    for (let x = 0; x < PW; x++) if (s.hedge[x] > (S.dow(s) === 5 ? 2 : 3)) S.act(s, 'schere', x, PH);
    let beds = s.tiles.filter(t => t.t === 'bed').length;
    each((t, x, y) => { if (beds < S.needBeds(s) + 3 && t.t === 'lawn' && s.energy > 40) { if (S.act(s, 'hacke', x, y).ok) beds++; } });
  }
  each((t, x, y) => {
    if (t.t !== 'bed' || t.crop) return;
    const id = bestCrop(s, t); if (!id) return;
    if (!s.seeds[id]) S.buySeed(s, id, 1);
    S.act(s, 'saat', x, y, id);
  });
  each((t, x, y) => {
    if (!t.crop || t.crop.wet || S.ripe(t.crop)) return;
    if (!s.water) S.act(s, 'kanne', 0, 0), S.act(s, 'hand', s.up.barrel ? 4 : 3, 0);
    S.act(s, 'kanne', x, y);
  });
  each((t, x, y) => { if (t.crop && !t.crop.fert && s.fert) S.act(s, 'duenger', x, y); });
  for (const u of UPG) if (S.upgAvail(s, u) && s.money >= u.cost + 60) S.upgrade(s, u.id);
  S.tick(s, 600);
  return S.sleep(s);
}

function check(s) {
  for (const k of ['money', 'energy', 'rep', 'water', 'fert', 'day']) assert(Number.isFinite(s[k]) && s[k] >= 0, k + ' = ' + s[k]);
  assert(s.energy <= S.maxEnergy(s) && s.water <= S.canCap(s));
  for (const id in CROPS) assert(s.inv[id] >= 0 && s.seeds[id] >= 0 && s.jars[id] >= 0 && s.price[id] >= .5 && s.price[id] <= 1.4);
  for (const t of s.tiles) if (t.crop) assert(t.t === 'bed' && CROPS[t.crop.id], 'Pflanze nur im Beet');
  assert(s.strikes <= 3 && s.hedge.every(h => h >= 1 && h <= 6));
}

// 1. Regeln im Einzelnen
{
  const s = S.newGame(1);
  assert.strictEqual(S.act(s, 'saat', 5, 5, 'salat').ok, false, 'Säen braucht ein Beet');
  s.tiles[5 * PW + 5].w = null;
  assert(S.act(s, 'hacke', 5, 5).ok && S.act(s, 'saat', 5, 5, 'salat').ok);
  assert.strictEqual(S.act(s, 'saat', 5, 5, 'salat').ok, false, 'kein Doppelbesatz');
  s.tiles[5 * PW + 6] = { t: 'bed', w: null, crop: null };
  assert.strictEqual(S.act(s, 'saat', 6, 5, 'tomate').ok, false, 'Tomate nicht im Frühling');
  s.weather = 'sun'; s.forecast = 'sun';
  S.act(s, 'kanne', 5, 5); S.sleep(s);
  assert.strictEqual(s.tiles[5 * PW + 5].crop.age, 1, 'gegossen wächst');
  s.weather = 'sun'; s.tiles[5 * PW + 5].crop.wet = false; s.tiles[5 * PW + 5].crop.pest = null; S.sleep(s);
  assert.strictEqual(s.tiles[5 * PW + 5].crop.age, 1, 'trocken wächst nicht');
  s.min = 800; const n0 = s.noise; S.act(s, 'schere', 0, PH);
  assert.strictEqual(s.noise, n0 + 1, 'Schere in der Mittagsruhe ist Lärm');
  assert.strictEqual(S.migrate({ v: 99 }), null);
  assert(S.migrate(JSON.parse(JSON.stringify(s))));
}
// 2. Verwahrlosung führt zur Kündigung
{
  const s = S.newGame(2);
  for (let i = 0; i < 60 && !s.over; i++) S.sleep(s);
  assert(s.over && s.strikes === 3, 'Nichtstun kostet die Pacht');
}
// 3. Gleicher Startwert, gleicher Verlauf
{
  const a = S.newGame(7), b = S.newGame(7);
  for (let i = 0; i < 20; i++) { botDay(a); botDay(b); }
  assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
}
// 4. Bot spielt zwei Jahre
let wins = 0;
const V = process.argv.includes('-v');
for (let seed = 1; seed <= 12; seed++) {
  const s = S.newGame(seed * 7919), log = [];
  for (let d = 0; d < 56; d++) {
    const R = botDay(s); check(s);
    if (V) for (const l of R) if (/Abmahnung|kündigt/.test(l)) console.log(seed, 'Tag', s.day, l);
    assert(!s.over, `Bot verliert die Pacht an Tag ${d}, Startwert ${seed}`);
    if (s.day % 7 === 0) log.push(`${s.money}€/${s.rep}★`);
  }
  if (s.won) wins++;
  if (V) console.log(seed, s.won ? 'SIEG' : '    ', 'Abm', s.strikes, 'Ausbau', Object.values(s.up).join(''), log.join(' '));
  assert(s.rep >= 60, `Ansehen nach zwei Jahren zu niedrig: ${s.rep}`);
}
assert(wins >= 6, `Garten des Jahres muss in zwei Jahren erreichbar sein, Bot schafft ${wins}/12`);
console.log(`ok: alle Prüfungen bestanden, Bot wird in ${wins}/12 Läufen Garten des Jahres`);
