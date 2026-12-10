// Kleingartenkolonie: Darstellung, Eingabe und Menüs. Die Spielregeln stehen in sim.js.
(function () {
  const D = window.KGData, S = window.KGSim, AC = window.ArcadeCore || null;
  const { PW, PH, CROPS, NPCS, SEASONS, DOW, WEATHER, UPG, RULES } = D;
  const $ = id => document.getElementById(id);
  const cv = $('c'), g = cv.getContext('2d');
  const KEY = 'kleingarten_save';
  const TOOLS = [['hand', '🖐', 'Hand'], ['hacke', '⛏️', 'Hacke'], ['kanne', '💧', 'Gießen'], ['saat', '🌱', 'Säen'], ['duenger', '🧪', 'Dünger'], ['schere', '✂️', 'Schere']];
  const PATH = ['board', 'krause', 'schmidt', 'willi', 'ayse', 'juergen', 'lena', 'market']; // Stationen am Weg
  const FIXE = { tap: '🚰', barrel: '🛢️', compost: '🍂', sprinkler: '⛲' };

  let s = null, W, H, T, ox, oy, tool = 'hand', seedSel = 'salat', paused = true, cur = null, clock = 0, toastT = 0;
  const pl = { x: 4, y: 2, px: 4, py: 2, path: [], job: null };

  function resize() {
    const d = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; cv.width = W * d; cv.height = H * d; g.setTransform(d, 0, 0, d, 0, 0);
    const top = 112, bot = 84, rows = PH + 2.3;
    T = Math.floor(Math.min((W - 8) / PW, (H - top - bot) / rows));
    ox = (W - PW * T) / 2; oy = top + (H - top - bot - rows * T) / 2;
  }
  addEventListener('resize', resize); resize();

  // --- Ton, Meldungen, Speichern ---
  const mu = () => { $('mute').textContent = AC && AC.isMuted() ? '🔇' : '🔊'; };
  $('mute').onclick = () => { if (AC) AC.toggleMute(); mu(); }; mu();
  function fx(name) { if (AC && name) ({ coin: AC.coin, pop: AC.pop, powerup: AC.powerup, hit: AC.hit, water: () => AC.playTone(520, .08, 'sine', .08), snip: () => AC.playTone(900, .05, 'square', .05) }[name] || AC.pop)(); }
  function toast(msg) { if (!msg) return; $('toast').textContent = msg; $('toast').classList.add('on'); toastT = 2.4; }
  function res(r) { toast(r.msg); fx(r.ok ? r.fx : r.msg && 'hit'); return r; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} if (AC && s.rep > (Number(AC.getScore('kleingarten')) || 0)) AC.saveScore('kleingarten', s.rep); }
  function load() { try { return S.migrate(JSON.parse(localStorage.getItem(KEY))); } catch (e) { return null; } }
  addEventListener('visibilitychange', () => { if (document.hidden && s && !s.over) save(); });

  // --- Menüs ---
  const btn = (label, a, id, n, cls) => `<button data-a="${a}"${id ? ` data-id="${id}"` : ''}${n ? ` data-n="${n}"` : ''}${cls ? ` class="${cls}"` : ''}>${label}</button>`;
  const row = (text, btns, dim) => `<div class="row${dim ? ' dim' : ''}"><span>${text}</span>${btns}</div>`;
  const foot = (b) => `<div class="foot">${b || btn('Schließen', 'close', 0, 0, 'main')}</div>`;
  function open(html, again) { $('pb').innerHTML = html; $('pn').hidden = false; paused = true; cur = again || null; const m = $('pb').querySelector('.main'); if (m && !again) m.focus(); }
  function close() { $('pn').hidden = true; paused = false; cur = null; }

  function market() {
    let h = '<h2>🛒 Marktstand</h2><h3>Verkaufen</h3>', any = false;
    for (const id in CROPS) {
      const C = CROPS[id];
      if (s.inv[id]) { any = true; h += row(`${C.e} ${C.n} ×${s.inv[id]} · ${S.price(s, id)} €`, btn('1', 'sell', id, 1) + btn('Alle', 'sell', id, s.inv[id])); }
      if (s.jars[id]) { any = true; h += row(`🫙 ${C.n} ×${s.jars[id]} · ${S.jarPrice(s, id)} €`, btn('1', 'sellj', id, 1) + btn('Alle', 'sellj', id, s.jars[id])); }
    }
    if (!any) h += '<p class="dim">Nichts zu verkaufen.</p>';
    h += '<p><small>Wer viel auf einmal verkauft, drückt den Preis. Eingemachtes ist preisstabil und im Winter mehr wert.</small></p><h3>Saatgut</h3>';
    for (const id in CROPS) {
      const C = CROPS[id], now = S.inSeason(s, id);
      h += row(`${C.e} ${C.n} · ${C.seed} € <small>· ${C.d} Tage · ${C.s.map(i => SEASONS[i].e).join('')}${C.re ? ' · trägt mehrfach' : ''} · hast ${s.seeds[id]}</small>`, btn('+1', 'seed', id, 1) + btn('+5', 'seed', id, 5), !now);
    }
    h += row(`🧪 Dünger · 4 € <small>· +1 Ertrag · hast ${s.fert}</small>`, btn('+1', 'fert')) + '<h3>Ausbau</h3>';
    const ups = UPG.filter(u => S.upgAvail(s, u));
    h += ups.length ? ups.map(u => row(`${u.n} · ${u.cost} €<br><small>${u.d}</small>`, btn('Kaufen', 'upg', u.id), s.money < u.cost)).join('') : '<p class="dim">Alles ausgebaut.</p>';
    open(`<p><b>💶 ${s.money} €</b></p>` + h + foot(), market);
  }
  function npc(id) {
    const N = NPCS[id], n = s.npc[id], q = n.req;
    let h = `<h2>${N.e} ${N.n}</h2><p><small>${N.role}</small><br>Freundschaft: ${'❤️'.repeat(Math.min(n.fr, 3))}${'🤍'.repeat(Math.max(0, 3 - n.fr))}<br><small>Ab 3 Herzen: ${N.perk}.</small></p>`;
    if (q) { const C = CROPS[q.crop]; h += row(`„Hast du ${q.n}× ${C.e} ${C.n} für mich?" <small>noch ${q.left} Tage · du hast ${s.inv[q.crop]}</small>`, btn('Geben', 'deliver', id)); }
    else h += '<p class="dim">Hat gerade keinen Wunsch.</p>';
    if (id === 'krause' && S.festToday(s)) {
      h += `<h3>🎪 Sommerfest-Buffet (${s.festGiven}/15)</h3>`;
      for (const c in CROPS) if (s.inv[c]) h += row(`${CROPS[c].e} ${CROPS[c].n} ×${s.inv[c]}`, btn('1', 'donate', c, 1) + btn('Alle', 'donate', c, s.inv[c]));
    }
    open(h + foot(), () => npc(id));
  }
  function board() {
    const mark = ok => ok ? '✅' : '❌', hmax = Math.max(...s.hedge), winter = S.season(s) === 3;
    let h = '<h2>📋 Vereinsheim</h2><h3>Stand für den nächsten Kontrollgang</h3>';
    h += `<p>${mark(hmax <= 3)} Hecke: höchster Abschnitt Stufe ${hmax} (erlaubt 3)<br>${mark(S.weeds(s) <= 5)} Unkraut und Hügel: ${S.weeds(s)} (erlaubt 5)<br>`;
    h += winter ? '✅ Drittelregel: im Winter ausgesetzt<br>' : `${mark(S.planted(s) >= S.needBeds(s))} Drittelregel: ${S.planted(s)} von ${S.needBeds(s)} Feldern bepflanzt<br>`;
    h += `${mark(s.noise < 3)} Lärmmeldungen diese Woche: ${s.noise} (ab 3 Ärger)</p>`;
    h += `<p>⭐ Ansehen ${s.rep} von 100 · ⚠️ Abmahnungen ${s.strikes} von 3 · Jahresernte ${s.yearValue} €</p>`;
    h += '<h3>Vereinsordnung</h3><ul>' + RULES.map(r => `<li>${r}</li>`).join('') + '</ul>';
    h += '<h3>Termine</h3><ul><li>Sommer, Tag 4: Sommerfest (Ernte spenden)</li><li>Herbst, Tag 5: Erntewettbewerb (ab 300 € Jahresernte)</li><li>Herbst, Tag 7: Wahl zum Garten des Jahres</li></ul>';
    open(h + foot(), board);
  }
  function laube() {
    let h = '<h2>🏠 Laube</h2>';
    if (s.up.laube >= 2) {
      h += `<h3>Einmachen (3 Stück + ${S.perk(s, 'ayse') ? 'geschenktes Glas' : '3 € fürs Glas'})</h3>`;
      const can = Object.keys(CROPS).filter(id => s.inv[id] >= 3);
      h += can.length ? can.map(id => row(`${CROPS[id].e} ${CROPS[id].n} ×${s.inv[id]} → 🫙 ${S.jarPrice(s, id)} €`, btn('Einmachen', 'jar', id))).join('') : '<p class="dim">Dafür brauchst du 3 Stück von einer Sorte.</p>';
    }
    open(h + '<p>Der Tag endet, über Nacht wächst alles Gegossene. Der Spielstand wird gespeichert.</p>' + foot(btn('😴 Schlafen gehen', 'sleep', 0, 0, 'main') + btn('Noch nicht', 'close')), laube);
  }
  function seedPick() {
    const have = Object.keys(CROPS).filter(id => s.seeds[id]);
    open('<h2>🌱 Saatgut wählen</h2>' + (have.length ? have.map(id => row(`${CROPS[id].e} ${CROPS[id].n} ×${s.seeds[id]} <small>${CROPS[id].s.map(i => SEASONS[i].e).join('')}</small>`, btn('Nehmen', 'pick', id), !S.inSeason(s, id))).join('') : '<p class="dim">Kein Saatgut. Kaufe welches am Marktstand unten rechts.</p>') + foot());
  }
  function report(lines, title) {
    const se = SEASONS[S.season(s)];
    open(`<h2>${title || `${se.e} ${se.n}, Tag ${s.day % 7 + 1} (${DOW[S.dow(s)]})`}</h2>` + (lines.length ? '<ul>' + lines.map(l => `<li>${l}</li>`).join('') + '</ul>' : '<p>Eine ruhige Nacht.</p>')
      + `<p>Heute: ${WEATHER[s.weather].e} ${WEATHER[s.weather].n} · morgen: ${WEATHER[s.forecast].e} ${WEATHER[s.forecast].n}</p>` + foot(btn(s.over ? 'Neu anfangen' : 'An die Arbeit', s.over ? 'new' : 'close', 0, 0, 'main')));
  }
  function startMenu() {
    let old = load(); if (old && old.over) old = null;
    open('<h2>🌻 Kleingartenkolonie</h2><p>Parzelle 7 im KGV „Frohe Scholle" ist frei geworden. Sie ist verwildert, die Hecke wuchert und Herr Krause vom Vorstand schaut genau hin.</p>'
      + '<p>Mach daraus den <b>Garten des Jahres</b>.</p>' + foot((old ? btn(`Weiter (Tag ${old.day + 1}, ⭐ ${old.rep})`, 'cont', 0, 0, 'main') : '') + btn('Neues Spiel', 'new', 0, 0, old ? '' : 'main')));
  }
  function doSleep() {
    pl.path = []; pl.job = null;
    const was = s.won, R = S.sleep(s); save();
    if (s.over) { fx('hit'); if (AC) AC.gameOver(); return report(R, '📪 Kündigung'); }
    if (s.won && !was) { fx('powerup'); return report(R, '🏆 Garten des Jahres'); }
    report(R);
  }

  const A = {
    close, sleep: doSleep, cont: () => { s = load(); place(); close(); },
    new: () => {
      const old = load(); if (old && !old.over && !confirm('Der alte Spielstand wird überschrieben. Neu anfangen?')) return;
      s = S.newGame(Date.now() % 2147483647); place(); save();
      report(['Werkzeug wählst du unten, dann tippst du auf ein Feld. Mit ⛏️ legst du Beete an, mit 🌱 säst du, mit 💧 gießt du jeden Tag.',
        'Wasser gibt es am 🚰 neben der Laube. Abends tippst du auf die 🏠 und gehst schlafen.',
        'Unten am Weg stehen die Nachbarn, der 🛒 Marktstand und das 📋 Vereinsheim mit der Vereinsordnung.',
        'Sonntagabend ist Kontrollgang. Die erste Woche ist Probezeit.'], '👨‍💼 Herr Krause begrüßt dich');
    },
    sell: d => res(S.sell(s, d.id, +d.n)), sellj: d => res(S.sell(s, d.id, +d.n, true)),
    seed: d => { if (res(S.buySeed(s, d.id, +d.n)).ok && !s.seeds[seedSel]) seedSel = d.id; }, fert: () => res(S.buyFert(s)),
    upg: d => res(S.upgrade(s, d.id)), jar: d => res(S.preserve(s, d.id)), deliver: d => res(S.deliver(s, d.id)), donate: d => res(S.donate(s, d.id, +d.n)),
    pick: d => { seedSel = d.id; tool = 'saat'; close(); }
  };
  $('pb').addEventListener('click', e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const again = cur; A[b.dataset.a](b.dataset);
    if (again && cur === again) again(); // Zahlen im offenen Menü auffrischen
  });

  // --- Werkzeugleiste ---
  $('bar').innerHTML = TOOLS.map(([id, e, n], i) => `<button data-t="${id}" title="${n} (Taste ${i + 1})"><b>${e}</b><span>${n}</span></button>`).join('');
  function setTool(id) { if (!s) return; if (id === 'saat' && (tool === 'saat' || !s.seeds[seedSel])) seedPick(); tool = id; }
  $('bar').addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (b) setTool(b.dataset.t); });

  // --- Laufen und Handeln ---
  function place() { Object.assign(pl, { x: 4, y: 2, px: 4, py: 2, path: [], job: null }); if (!s.seeds[seedSel]) seedSel = Object.keys(CROPS).find(id => s.seeds[id]) || 'salat'; }
  const walk = (x, y) => x >= 0 && y >= 0 && x < PW && y < PH && s.tiles[y * PW + x].t !== 'fix';
  function pathTo(tx, ty) { // Breitensuche zum nächsten begehbaren Feld auf oder neben dem Ziel
    const prev = new Map([[pl.y * PW + pl.x, -1]]), q = [[pl.x, pl.y]];
    while (q.length) {
      const [x, y] = q.shift();
      if (Math.abs(x - tx) <= 1 && Math.abs(y - ty) <= 1) {
        const out = []; for (let k = y * PW + x; prev.get(k) !== -1; k = prev.get(k)) out.unshift([k % PW, Math.floor(k / PW)]);
        return out;
      }
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = x + dx, Y = y + dy, k = Y * PW + X;
        if (walk(X, Y) && !prev.has(k)) { prev.set(k, y * PW + x); q.push([X, Y]); }
      }
    }
    return null;
  }
  function order(x, y) {
    if (y < PH && s.tiles[y * PW + x].k === 'laube') { x = 1; y = 1; } // die hintere Laubenreihe hat kein begehbares Nachbarfeld
    const p = pathTo(x, y); if (!p) return toast('Da komme ich nicht hin.'); pl.path = p; pl.job = { x, y };
  }
  function doJob() {
    const j = pl.job; pl.job = null;
    const r = S.act(s, tool, j.x, j.y, seedSel);
    if (r.sleep) return laube();
    res(r);
    if (tool === 'saat' && !s.seeds[seedSel]) { const nx = Object.keys(CROPS).find(id => s.seeds[id] && S.inSeason(s, id)); if (nx) seedSel = nx; }
  }
  cv.addEventListener('pointerdown', e => {
    if (!s || paused) return;
    const fxp = (e.clientX - ox) / T, fy = (e.clientY - oy) / T;
    if (fxp < 0 || fxp >= PW || fy < 0) return;
    if (fy < PH) return order(Math.floor(fxp), Math.floor(fy));
    if (fy < PH + .7) return order(Math.floor(fxp), PH);
    if (fy < PH + 2.3) { const id = PATH[Math.floor(fxp / PW * PATH.length)]; id === 'market' ? market() : id === 'board' ? board() : npc(id); }
  });
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && cur !== null) return close();
    if (!s || paused || e.target.tagName === 'BUTTON' && (e.key === ' ' || e.key === 'Enter')) return;
    const mv = { ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0], ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1] }[e.key];
    if (mv) {
      e.preventDefault(); if (pl.path.length) return;
      const X = pl.x + mv[0], Y = pl.y + mv[1];
      if (walk(X, Y)) { pl.path = [[X, Y]]; pl.job = null; }
      else if (X >= 0 && X < PW && Y >= 0 && Y <= PH) { pl.job = { x: X, y: Y }; } // gegen Laube, Hahn oder Hecke laufen = benutzen
    } else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!pl.path.length) pl.job = { x: pl.x, y: pl.y }; }
    else if (e.key >= '1' && e.key <= '6') setTool(TOOLS[e.key - 1][0]);
    else if (e.key === 'm') market(); else if (e.key === 'v') board();
  });

  // --- Zeichnen ---
  function em(ch, x, y, size) { g.fillStyle = '#000'; g.font = `${size}px serif`; g.fillText(ch, x, y); }
  function draw() {
    g.fillStyle = s && S.season(s) === 3 ? '#9fb3b0' : '#2f5a35'; g.fillRect(0, 0, W, H);
    if (!s) return;
    const se = S.season(s), snow = se === 3;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
      const t = s.tiles[y * PW + x], X = ox + x * T, Y = oy + y * T, c = t.crop;
      g.fillStyle = snow ? ((x + y) % 2 ? '#eef3f4' : '#e4ecee') : (x + y) % 2 ? '#62a455' : '#5a9a4e'; g.fillRect(X, Y, T, T);
      if (t.t === 'fix') { g.fillStyle = '#0002'; g.fillRect(X, Y, T, T); if (FIXE[t.k]) em(FIXE[t.k], X + T / 2, Y + T / 2, T * .7); continue; }
      if (t.t === 'bed') {
        g.fillStyle = c && c.wet ? '#553722' : '#80593a'; g.beginPath(); g.roundRect(X + 2, Y + 2, T - 4, T - 4, 5); g.fill();
        if (t.gh) { g.strokeStyle = '#bfe9ff'; g.lineWidth = 2; g.strokeRect(X + 3, Y + 3, T - 6, T - 6); }
      }
      if (t.w) em(t.w === 'mole' ? '🟤' : '🌾', X + T / 2, Y + T / 2, T * .6);
      if (!c) continue;
      const C = CROPS[c.id], rp = S.ripe(c);
      if (rp) em(C.e, X + T / 2, Y + T / 2 + Math.sin(clock * 3 + x + y) * T * .03, T * .68);
      else em('🌱', X + T / 2, Y + T / 2, T * (.3 + .4 * c.age / C.d));
      if (!rp && !c.wet) em('💧', X + T * .8, Y + T * .22, T * .26);
      if (c.fert) em('✨', X + T * .2, Y + T * .8, T * .26);
      if (c.pest) em(c.pest === 'snail' ? '🐌' : '🐭', X + T * .68, Y + T * .7, T * .5);
    }
    em('🏠', ox + 1.5 * T, oy + T, T * 1.7);

    const hy = oy + PH * T; // Hecke, dann Weg
    for (let x = 0; x < PW; x++) {
      const h = s.hedge[x], hh = T * (.14 + .1 * h);
      g.fillStyle = h > 3 ? '#1f5a17' : '#3c8a2c'; g.beginPath(); g.roundRect(ox + x * T + 1, hy + T * .72 - hh, T - 2, hh, 6); g.fill();
      if (h > 3) { g.strokeStyle = '#ff5a4d'; g.lineWidth = 2; g.stroke(); }
      g.fillStyle = h > 3 ? '#ffb3ab' : '#d9f2cf'; g.font = `700 ${Math.max(9, T * .24)}px system-ui, sans-serif`; g.fillText(h, ox + (x + .5) * T, hy + T * .72 - hh / 2);
    }
    g.fillStyle = snow ? '#d9d2c4' : '#c9b48a'; g.fillRect(ox, hy + T * .74, PW * T, T * 1.5);
    const sw = PW * T / PATH.length, py = hy + T * 1.3;
    PATH.forEach((id, i) => {
      const cx = ox + (i + .5) * sw, N = NPCS[id];
      em(N ? N.e : id === 'market' ? '🛒' : '📋', cx, py, Math.min(T * .8, sw * .7));
      g.fillStyle = '#2b2416'; g.font = `700 ${Math.max(9, Math.min(12, sw * .2))}px system-ui, sans-serif`;
      g.fillText(N ? N.n.split(' ').pop() : id === 'market' ? 'Markt' : 'Verein', cx, py + T * .62);
      if (N && s.npc[id].req) em('❗', cx + sw * .3, py - T * .3, T * .32);
      if (id === 'krause' && S.festToday(s)) em('🎪', cx - sw * .3, py - T * .3, T * .32);
    });

    if (pl.job) { const j = pl.job; g.strokeStyle = '#ffd23f'; g.lineWidth = 2; g.strokeRect(ox + j.x * T + 1, oy + j.y * T + 1, T - 2, (j.y === PH ? .72 : 1) * T - 2); }
    em('🧑‍🌾', ox + (pl.px + .5) * T, oy + (pl.py + .45) * T, T * .8);

    if (s.weather === 'rain' || s.weather === 'snow') {
      g.strokeStyle = g.fillStyle = s.weather === 'rain' ? '#bfdcff88' : '#fffc';
      for (let i = 0; i < 60; i++) {
        const x = (i * 97 + clock * (snow ? 20 : 60)) % W, y = (i * 53 + clock * (snow ? 60 : 500)) % H;
        if (snow) g.fillRect(x, y, 3, 3); else { g.beginPath(); g.moveTo(x, y); g.lineTo(x - 3, y + 10); g.stroke(); }
      }
    }
    const night = Math.max(0, (s.min - 1140) / 180); // ab 19 Uhr wird es dunkel
    if (night) { g.fillStyle = `rgba(10,16,50,${Math.min(.45, night * .45)})`; g.fillRect(0, 0, W, H); }
  }
  function hud() {
    const se = SEASONS[S.season(s)], hh = Math.floor(s.min / 60), mm = String(Math.floor(s.min % 60 / 10) * 10).padStart(2, '0');
    const txt = `${se.e} ${se.n} ${s.day % 7 + 1}/7 (${DOW[S.dow(s)]}) · Jahr ${Math.floor(s.day / 28) + 1} · ${hh}:${mm}${S.isRest(s) ? ' 🤫 Ruhezeit' : ''} · ${WEATHER[s.weather].e} morgen ${WEATHER[s.forecast].e}`
      + `\n💶 ${s.money} € · ⚡ ${s.energy}/${S.maxEnergy(s)} · 💧 ${s.water}/${S.canCap(s)} · 🧪 ${s.fert} · ⭐ ${s.rep} · ⚠️ ${s.strikes}/3`;
    if ($('hud').textContent !== txt) { $('hud').textContent = txt; $('hud').style.whiteSpace = 'pre-line'; }
    for (const b of $('bar').children) {
      b.setAttribute('aria-pressed', b.dataset.t === tool);
      if (b.dataset.t === 'saat') { const t = `${CROPS[seedSel].e}`, n = `Säen ×${s.seeds[seedSel]}`; if (b.firstChild.textContent !== t) b.firstChild.textContent = t; if (b.lastChild.textContent !== n) b.lastChild.textContent = n; }
    }
  }

  function update(dt) {
    clock += dt;
    if ((toastT -= dt) <= 0) $('toast').classList.remove('on');
    if (!s) return;
    if (!paused && !s.over) {
      const sp = 9 * dt, dx = pl.x - pl.px, dy = pl.y - pl.py, dist = Math.hypot(dx, dy);
      if (dist > sp) { pl.px += dx / dist * sp; pl.py += dy / dist * sp; }
      else {
        pl.px = pl.x; pl.py = pl.y;
        if (pl.path.length) [pl.x, pl.y] = pl.path.shift(); else if (pl.job) doJob();
      }
      if (!paused && S.tick(s, dt * 4)) { toast('22 Uhr, du fällst ins Bett.'); doSleep(); } // 4 Spielminuten pro Sekunde
    }
    hud();
  }
  let last = performance.now();
  function frame(now) { update(Math.min(.05, (now - last) / 1000)); last = now; draw(); requestAnimationFrame(frame); }
  window.KG = { get s() { return s; }, S, pl, step: update }; // Zugriff für Tests in der Konsole
  startMenu();
  requestAnimationFrame(frame);
})();
