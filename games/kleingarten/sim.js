// Kleingartenkolonie: Simulationskern ohne DOM. Der Spielstand s ist reines JSON, alle Zufallswerte kommen aus s.rng.
(function (root) {
  const node = typeof module !== 'undefined' && module.exports;
  const D = node ? require('./data.js') : root.KGData;
  const { PW, PH, CROPS, NPCS, UPG, FIX, GH, SEASONS } = D;
  const idx = (x, y) => y * PW + x;

  function rnd(s) { // mulberry32
    s.rng = (s.rng + 0x6D2B79F5) | 0; let t = s.rng;
    t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  const season = s => Math.floor(s.day / 7) % 4;
  const dow = s => s.day % 7;
  const yday = s => s.day % 28;
  const perk = (s, id) => s.npc[id].fr >= 3;
  const maxEnergy = s => [100, 140, 180][s.up.laube - 1];
  const canCap = s => [10, 20, 40][s.up.can - 1];
  const isRest = s => dow(s) === 6 || (s.min >= 780 && s.min < 900);
  const ripe = c => c.age >= CROPS[c.id].d;
  const inSeason = (s, id, t) => !!(t && t.gh) || CROPS[id].s.includes(season(s));
  const price = (s, id) => Math.max(1, Math.round(CROPS[id].sell * s.price[id] * (perk(s, 'juergen') ? 1.15 : 1)));
  const jarPrice = (s, id) => Math.round(CROPS[id].sell * 4 * (season(s) === 3 ? 1.5 : 1));
  const planted = s => s.tiles.filter(t => t.crop).length;
  const needBeds = s => Math.ceil(s.tiles.filter(t => t.t !== 'fix').length / 3);
  const weeds = s => s.tiles.filter(t => t.w).length;
  const ok = (msg, fx) => ({ ok: true, msg: msg || '', fx });
  const fail = msg => ({ ok: false, msg: msg || '' });
  const TIRED = 'Du bist zu müde. Ab in die Laube.';
  const POOR = 'Zu wenig Geld.';

  function setFix(s, k) { for (const [x, y] of FIX[k]) s.tiles[idx(x, y)] = { t: 'fix', k, w: null, crop: null }; }
  function spawnWeeds(s, n, kind) {
    const free = s.tiles.filter(t => t.t !== 'fix' && !t.crop && !t.w && !t.gh);
    for (; n > 0 && free.length; n--) free.splice(Math.floor(rnd(s) * free.length), 1)[0].w = kind || 'weed';
  }
  function rollWeather(s, day) {
    const se = Math.floor(day / 7) % 4, r = rnd(s);
    if (se === 3) return 'snow';
    if (day > 28 && day % 28 === 1 && r < .35) return 'frost'; // Spätfrost am zweiten Frühlingstag, im ersten Jahr verschont
    const tab = [[['sun', .4], ['cloud', .65], ['rain', 1]], [['sun', .4], ['heat', .7], ['rain', .9], ['cloud', 1]], [['sun', .25], ['cloud', .6], ['rain', 1]]][se];
    return tab.find(e => r < e[1])[0];
  }

  function newGame(seed) {
    const s = {
      v: 1, rng: seed | 0, day: 0, min: 360, money: 30, energy: 100, rep: 0, strikes: 0, noise: 0, water: 10, fert: 0,
      tiles: [], hedge: [], inv: {}, seeds: {}, jars: {}, price: {}, npc: {},
      up: { can: 1, laube: 1, barrel: 0, compost: 0, gh: 0, shears: 0, sprinkler: 0 },
      weather: 'sun', forecast: 'sun', drought: 0, yearValue: 0, festGiven: 0, won: false, over: false
    };
    for (let i = 0; i < PW * PH; i++) s.tiles.push({ t: 'lawn', w: null, crop: null });
    setFix(s, 'laube'); setFix(s, 'tap');
    for (const id in CROPS) { s.inv[id] = 0; s.jars[id] = 0; s.seeds[id] = 0; s.price[id] = 1; }
    Object.assign(s.seeds, { salat: 12, kartoffel: 6, zwiebel: 6 });
    for (const id in NPCS) s.npc[id] = { fr: 0, req: null };
    for (let i = 0; i < PW; i++) s.hedge.push(3 + Math.floor(rnd(s) * 3));
    spawnWeeds(s, 14);
    s.forecast = rollWeather(s, 1);
    return s;
  }
  // shortcut: nur Version 1 bekannt, fremde Stände werden verworfen; bei v2 hier umschreiben statt null liefern
  function migrate(o) { return o && o.v === 1 && Array.isArray(o.tiles) && o.tiles.length === PW * PH ? o : null; }

  function spend(s, e) { if (s.energy < e) return false; s.energy -= e; return true; }
  function noisy(s) {
    if (!isRest(s) || perk(s, 'schmidt')) return '';
    s.noise++; s.npc.schmidt.fr = Math.max(0, s.npc.schmidt.fr - 1);
    return ` Ruhezeit! Frau Schmidt notiert den Lärm (${s.noise}/3).`;
  }
  function harvest(s, t) {
    const c = t.crop, C = CROPS[c.id], n = C.y + (c.fert ? 1 : 0) + (C.re && perk(s, 'lena') ? 1 : 0);
    s.inv[c.id] += n; s.yearValue += n * C.sell;
    if (C.re) { c.age = C.d - C.re; c.fert = false; } else t.crop = null;
    return n;
  }

  // Werkzeug auf Feld (x, y) anwenden; y === PH ist die Hecke.
  function act(s, tool, x, y, seedId) {
    if (s.over) return fail('Die Pacht ist gekündigt.');
    if (y === PH) {
      if (tool !== 'schere') return fail('Für die Hecke brauchst du die Schere.');
      if (!spend(s, s.up.shears ? 6 : 3)) return fail(TIRED);
      if (s.up.shears) s.hedge.fill(1); else s.hedge[x] = 1;
      return ok('Hecke gestutzt.' + noisy(s), 'snip');
    }
    const t = s.tiles[idx(x, y)], c = t.crop;
    if (t.t === 'fix') {
      if (t.k === 'laube') return { ok: false, msg: '', sleep: true };
      if (t.k === 'tap' || t.k === 'barrel') {
        if (t.k === 'tap' && s.drought) return fail('Dürre: Der Wasserhahn ist gesperrt.');
        s.water = canCap(s); return ok('Kanne gefüllt.', 'water');
      }
      return fail();
    }
    if (tool === 'hand') {
      if (c && c.pest) { if (!spend(s, 1)) return fail(TIRED); c.pest = null; return ok('Schädling abgesammelt.', 'pop'); }
      if (t.w) { if (!spend(s, 2)) return fail(TIRED); t.w = null; return ok('Gejätet.', 'pop'); }
      if (c && ripe(c)) { if (!spend(s, 1)) return fail(TIRED); const id = c.id; return ok(`+${harvest(s, t)} ${CROPS[id].n}`, 'coin'); }
      return fail(c ? 'Noch nicht reif.' : 'Hier gibt es nichts zu tun.');
    }
    if (tool === 'hacke') {
      if (t.w) { if (!spend(s, 3)) return fail(TIRED); t.w = null; return ok('Weggehackt.' + noisy(s), 'pop'); }
      if (t.t === 'lawn') { if (!spend(s, 4)) return fail(TIRED); t.t = 'bed'; return ok('Beet angelegt.' + noisy(s), 'pop'); }
      return fail(c ? 'Hier wächst schon etwas.' : 'Schon umgegraben.');
    }
    if (tool === 'kanne') {
      if (s.water <= 0) return fail('Kanne leer. Fülle sie am Wasserhahn.');
      const r = s.up.can, hit = [];
      for (let dy = r === 3 ? -1 : 0; dy <= (r === 3 ? 1 : 0); dy++) for (let dx = r > 1 ? -1 : 0; dx <= (r > 1 ? 1 : 0); dx++) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= PW || Y >= PH) continue;
        const cc = s.tiles[idx(X, Y)].crop;
        if (cc && !cc.wet) hit.push(cc);
      }
      if (!hit.length) return fail('Hier braucht nichts Wasser.');
      if (!spend(s, 1)) return fail(TIRED);
      s.water--; hit.forEach(cc => { cc.wet = true; });
      return ok('', 'water');
    }
    if (tool === 'saat') {
      if (t.t !== 'bed') return fail('Erst mit der Hacke ein Beet anlegen.');
      if (c) return fail('Hier wächst schon etwas.');
      if (t.w) return fail('Erst jäten.');
      if (!seedId || !s.seeds[seedId]) return fail('Kein Saatgut. Kaufe welches am Marktstand.');
      if (!inSeason(s, seedId, t)) return fail(`${CROPS[seedId].n} wächst jetzt nicht.`);
      if (!spend(s, 1)) return fail(TIRED);
      s.seeds[seedId]--;
      t.crop = { id: seedId, age: 0, dry: 0, wet: !t.gh && (s.weather === 'rain' || s.weather === 'snow'), fert: false, pest: null };
      return ok('', 'pop');
    }
    if (tool === 'duenger') {
      if (!c) return fail('Dünger gehört an eine Pflanze.');
      if (c.fert) return fail('Schon gedüngt.');
      if (s.fert <= 0) return fail('Kein Dünger. Kompost bauen oder am Stand kaufen.');
      if (!spend(s, 1)) return fail(TIRED);
      s.fert--; c.fert = true; return ok('Gedüngt: +1 Ertrag.', 'pop');
    }
    return fail('Die Hecke steht unten am Weg.');
  }

  // --- Handel und Verein ---
  function buySeed(s, id, n) { const c = CROPS[id].seed * n; if (s.money < c) return fail(POOR); s.money -= c; s.seeds[id] += n; return ok('', 'pop'); }
  function buyFert(s) { if (s.money < 4) return fail(POOR); s.money -= 4; s.fert++; return ok('', 'pop'); }
  function sell(s, id, n, jar) {
    const have = jar ? s.jars : s.inv; n = Math.min(n, have[id]);
    if (n <= 0) return fail('Nichts zu verkaufen.');
    // Überangebot drückt den Preis: jedes Stück senkt den Kurs um 2 %, bezahlt wird der Mittelwert
    const f = jar ? 1 : Math.max(.5, s.price[id] - .01 * n) / s.price[id];
    const p = Math.max(n, Math.round((jar ? jarPrice(s, id) : price(s, id)) * n * f));
    have[id] -= n; s.money += p;
    if (!jar) s.price[id] = Math.max(.5, s.price[id] - .02 * n);
    return ok(`+${p} €`, 'coin');
  }
  const upgAvail = (s, u) => u.lvl ? s.up[u.id] === u.lvl - 1 : !s.up[u.id];
  function upgrade(s, id) {
    const u = UPG.find(u => u.id === id && upgAvail(s, u));
    if (!u) return fail('Nicht verfügbar.');
    if (s.money < u.cost) return fail(POOR);
    s.money -= u.cost; s.up[id] = u.lvl || 1;
    if (FIX[id] && id !== 'laube') setFix(s, id);
    if (id === 'gh') for (const [x, y] of GH) Object.assign(s.tiles[idx(x, y)], { t: 'bed', gh: true, w: null });
    if (id === 'can') s.water = canCap(s);
    return ok(u.n + ' gekauft.', 'powerup');
  }
  function preserve(s, id) {
    if (s.up.laube < 2) return fail('Dafür brauchst du die Laube mit Küche.');
    if (s.inv[id] < 3) return fail('Du brauchst 3 Stück.');
    const cost = perk(s, 'ayse') ? 0 : 3;
    if (s.money < cost) return fail(POOR);
    s.money -= cost; s.inv[id] -= 3; s.jars[id]++;
    return ok('1 Glas eingemacht.', 'pop');
  }
  function deliver(s, id) {
    const n = s.npc[id], q = n.req;
    if (!q) return fail('Kein Wunsch offen.');
    if (s.inv[q.crop] < q.n) return fail(`Du hast nur ${s.inv[q.crop]} von ${q.n}.`);
    const pay = Math.round(q.n * CROPS[q.crop].sell * 1.5);
    s.inv[q.crop] -= q.n; s.money += pay; s.rep += 2; n.fr++; n.req = null;
    return ok(`Danke! +${pay} €, +2 Ansehen.`, 'coin');
  }
  const festToday = s => yday(s) === 10;
  function donate(s, id, n) {
    if (!festToday(s)) return fail('Heute ist kein Sommerfest.');
    n = Math.min(n, s.inv[id], 15 - s.festGiven);
    if (n <= 0) return fail(s.festGiven >= 15 ? 'Das Buffet ist voll.' : 'Davon hast du nichts.');
    s.inv[id] -= n; s.festGiven += n; s.rep += n;
    return ok(`Gespendet: +${n} Ansehen.`, 'coin');
  }

  function inspect(s, R) {
    const V = [];
    if (s.hedge.some(h => h > 3)) V.push('Hecke über der erlaubten Höhe');
    if (weeds(s) > 5) V.push('Parzelle verwildert');
    if (season(s) < 3 && planted(s) < needBeds(s)) V.push(`Drittelregel verletzt (${planted(s)} von ${needBeds(s)} Feldern bepflanzt)`);
    if (s.noise >= 3) V.push('wiederholte Ruhestörung');
    if (V.length && perk(s, 'krause')) R.push('Herr Krause drückt ein Auge zu: ' + V.pop() + '.');
    if (!V.length) { s.rep += 8; R.push('Kontrollgang: vorbildlich! +8 Ansehen.'); return; }
    if (s.day < 7) { R.push('Kontrollgang in der Probezeit, noch ohne Folgen: ' + V.join('; ') + '.'); return; }
    s.strikes++; s.rep = Math.max(0, s.rep - 3 * V.length);
    R.push(`Abmahnung ${s.strikes}/3: ${V.join('; ')}.`);
    if (s.strikes >= 3) { s.over = true; R.push('Der Vorstand kündigt dir die Pacht.'); }
  }
  function contest(s, R) {
    const v = s.yearValue, m = v >= 1300 ? ['Gold', 20, 100] : v >= 700 ? ['Silber', 10, 50] : v >= 300 ? ['Bronze', 5, 20] : null;
    if (!m) { R.push(`Erntewettbewerb: Mit einer Jahresernte im Wert von ${v} € gehst du leer aus.`); return; }
    s.rep += m[1]; s.money += m[2];
    R.push(`Erntewettbewerb: ${m[0]} für eine Jahresernte im Wert von ${v} €! +${m[1]} Ansehen, +${m[2]} €.`);
  }
  function award(s, R) {
    if (s.won) return;
    if (s.rep >= 100 && !s.strikes) { s.won = true; R.push('🏆 Deine Parzelle ist Garten des Jahres!'); }
    else R.push(`Garten des Jahres geht an Parzelle 12. Du hast ${s.rep} von 100 Ansehen` + (s.strikes ? ' und noch eine Abmahnung.' : '.'));
  }

  const tick = (s, minutes) => (s.min += minutes) >= 1320; // true: es ist 22 Uhr, ab ins Bett

  // Tag beenden. Liefert die Meldungen für den nächsten Morgen.
  function sleep(s) {
    const R = [], se0 = season(s), rained = s.weather === 'rain';
    if (dow(s) === 6) inspect(s, R);
    if (s.over) return R;
    if (yday(s) === 18) contest(s, R);
    if (yday(s) === 20) award(s, R);

    const frost = s.weather === 'frost' || s.weather === 'snow', heat = s.weather === 'heat';
    let dead = 0, eaten = 0, frozen = 0;
    for (const t of s.tiles) {
      const c = t.crop; if (!c) continue;
      if (c.pest) { t.crop = null; eaten++; continue; }
      if (frost && !CROPS[c.id].hardy && !t.gh) { t.crop = null; frozen++; continue; }
      if (c.wet) { c.dry = 0; if (!ripe(c)) c.age++; }
      else if (!ripe(c) && (c.dry += heat ? 2 : 1) >= 3) { t.crop = null; dead++; } // reife Pflanzen warten geduldig
      c.wet = false;
    }
    if (frozen) R.push(`Der Frost hat ${frozen} Pflanzen erwischt.`);
    if (dead) R.push(`${dead} Pflanzen sind vertrocknet.`);
    if (eaten) R.push(`Schädlinge haben ${eaten} Pflanzen gefressen.`);
    if (s.drought > 0) s.drought--;

    s.day++; s.min = 360; s.energy = maxEnergy(s);
    const se = season(s), yd = yday(s);
    if (yd === 0 && s.day) {
      s.yearValue = 0; s.festGiven = 0;
      if (s.strikes) { s.strikes--; R.push('Neues Gartenjahr: Eine Abmahnung ist verfallen.'); }
    }
    if (se !== se0) {
      let gone = 0;
      for (const t of s.tiles) if (t.crop && !inSeason(s, t.crop.id, t)) { t.crop = null; gone++; }
      R.push(`${SEASONS[se].e} Der ${SEASONS[se].n} beginnt.` + (gone ? ` ${gone} Pflanzen der alten Saison sind eingegangen.` : ''));
    }
    if (dow(s) === 0) {
      s.noise = 0;
      if (perk(s, 'willi') && se < 3) {
        const ids = Object.keys(CROPS).filter(id => CROPS[id].s.includes(se)), id = ids[Math.floor(rnd(s) * ids.length)];
        s.seeds[id] += 3; R.push(`Opa Willi hat dir 3× ${CROPS[id].n}-Saat über den Zaun gereicht.`);
      }
    }
    if (yd === 9 && rnd(s) < .6) { s.drought = 3; R.push('Dürre! Drei Tage Hitze, der Wasserhahn ist gesperrt. Nur die Regentonne läuft.'); }
    s.weather = s.drought > 0 ? 'heat' : s.forecast;
    s.forecast = s.drought > 1 ? 'heat' : rollWeather(s, s.day + 1);

    const wetAll = s.weather === 'rain' || s.weather === 'snow';
    for (const t of s.tiles) if (t.crop && wetAll && !t.gh) t.crop.wet = true;
    if (s.up.sprinkler && !s.drought) {
      const [cx, cy] = FIX.sprinkler[0];
      for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) { const c = s.tiles[idx(x, y)].crop; if (c) c.wet = true; }
    }
    spawnWeeds(s, [2, 2, 1, 0][se]);
    if (se < 2 && rnd(s) < .12) { spawnWeeds(s, 1, 'mole'); R.push('Ein Maulwurf war da.'); }
    const grow = [.5, .5, .25, 0][se];
    for (let i = 0; i < PW; i++) if (rnd(s) < grow) s.hedge[i] = Math.min(6, s.hedge[i] + 1);

    if (se < 3) { // Schnecken nach Regen, ab und zu eine Wühlmaus
      const pest = (list, kind, n) => { for (; n > 0 && list.length; n--) list.splice(Math.floor(rnd(s) * list.length), 1)[0].pest = kind; };
      const open = s.tiles.filter(t => t.crop && !t.gh && !t.crop.pest).map(t => t.crop);
      if (rained) pest(open.filter(c => !ripe(c)), 'snail', 2);
      if (rnd(s) < .15) pest(open.filter(c => CROPS[c.id].root && !c.pest), 'vole', 1);
      if (open.some(c => c.pest)) R.push('Schädlinge im Beet! Sammle sie heute mit der Hand ab.');
    }
    for (const id in CROPS) s.price[id] = Math.min(1.4, Math.max(.6, s.price[id] + (rnd(s) - .5) * .3 + (1 - s.price[id]) * .3));
    const wanted = Object.keys(CROPS).filter(id => CROPS[id].s.includes(se) && se < 3);
    for (const id in s.npc) {
      const n = s.npc[id];
      if (n.req) { if (--n.req.left <= 0) n.req = null; }
      else if (wanted.length && rnd(s) < .35) n.req = { crop: wanted[Math.floor(rnd(s) * wanted.length)], n: 2 + Math.floor(rnd(s) * 4), left: 4 };
    }
    if (s.up.compost) s.fert += 2;
    // Sicherheitsnetz gegen die Pleite: ohne Pflanzen, Saat, Ernte und Geld hilft Opa Willi aus
    if (wanted.length && !planted(s) && s.money < 10 && !wanted.some(id => s.seeds[id]) && !Object.keys(CROPS).some(id => s.inv[id] || s.jars[id])) {
      const id = wanted.reduce((a, b) => CROPS[a].seed <= CROPS[b].seed ? a : b);
      s.seeds[id] += 8; R.push(`Opa Willi sieht dein leeres Beet und schenkt dir 8× ${CROPS[id].n}-Saat.`);
    }

    if (festToday(s)) R.push('🎪 Heute ist Sommerfest! Spende Ernte bei Herrn Krause: 1 Ansehen pro Stück, höchstens 15.');
    if (yd === 18) R.push('Heute Abend wird der Erntewettbewerb ausgewertet.');
    if (dow(s) === 5) R.push('Morgen ist Sonntag: Ruhetag und abends Kontrollgang. Hecke stutzen und hacken erledigst du besser heute.');
    if (dow(s) === 6) R.push('Sonntag: ganztägig Ruhezeit, abends Kontrollgang.');
    return R;
  }

  const S = {
    newGame, migrate, act, tick, sleep, buySeed, buyFert, sell, upgrade, upgAvail, preserve, deliver, donate,
    season, dow, yday, perk, maxEnergy, canCap, isRest, ripe, inSeason, price, jarPrice, planted, needBeds, weeds, festToday
  };
  if (node) module.exports = S; else root.KGSim = S;
})(typeof window !== 'undefined' ? window : globalThis);
