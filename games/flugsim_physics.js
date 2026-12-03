/**
 * Flugsimulator 3D – Flugphysik (6 Freiheitsgrade, Streifentheorie).
 * Körperachsen wie im Modell: x = rechts, y = oben, z = hinten (Nase = -z). Welt: y = oben, Norden = -z, Osten = +x.
 * Jede Flächen-Teilfläche (Flügelstreifen, Höhen-/Seitenleitwerk, Rumpf) rechnet ihre eigene Anströmung
 * inkl. Drehraten -> Rolldämpfung, Schiebe-Roll-Moment, einseitiger Strömungsabriss und Trudeln ergeben sich von selbst.
 * Selbsttest:  node games/flugsim_physics.js
 */
(function (root) {
'use strict';
const G = 9.80665, D2R = Math.PI / 180, KT = 1.94384, FT = 3.28084;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
function qMat(q) { // Körper -> Welt
  const [x, y, z, w] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
          2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
          2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
}
const mv = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const mtv = (m, v) => [m[0] * v[0] + m[3] * v[1] + m[6] * v[2], m[1] * v[0] + m[4] * v[1] + m[7] * v[2], m[2] * v[0] + m[5] * v[1] + m[8] * v[2]];
function qMul(a, b) {
  return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
          a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
}
const qAxis = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
function attitudeQuat(hdg, pitch, bank) { return qMul(qMul(qAxis([0, 1, 0], -hdg), qAxis([1, 0, 0], pitch)), qAxis([0, 0, 1], -bank)); }
function randn() { return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()); }
const lerpTab = (t, x) => { for (let i = 1; i < t.length; i++) if (x <= t[i][0]) { const f = (x - t[i - 1][0]) / (t[i][0] - t[i - 1][0]); return t[i - 1][1] + (t[i][1] - t[i - 1][1]) * f; } return t[t.length - 1][1]; };

/** ICAO-Standardatmosphäre (Troposphäre). */
function atmosphere(h) {
  const T = 288.15 - 0.0065 * clamp(h, -500, 11000);
  return { T, rho: 1.225 * Math.pow(T / 288.15, 4.256), a: Math.sqrt(401.87 * T) };
}

// Winkel in Grad, Längen in m, Massen in kg. I = [Nicken, Gieren, Rollen].
const TYPES = {
  lerche: {
    name: 'Lerche S-160', desc: 'Schulflugzeug · Hochdecker · 160 PS', massEmpty: 890, fuelMax: 110, I: [1825, 2667, 1285],
    wing: { b: 11, y: 0.85, chord: [[0, 1.63], [2.5, 1.63], [5.5, 1.13]], zq: [[0, -0.04], [5.5, -0.02]], dih: 4.5, inc: 1.5, wash: 2, a0: -2.5, stall: 17.5, cd0: 0.009, cm0: -0.04, flap: [0.6, 2.5], ail: [2.5, 5.1] },
    stab: { S: 3.35, b: 3.44, y: 0.3, z: 4.95, inc: -2, a: 3.47, tau: 0.6, max: 24, wash: 0.6, dw: 1 },
    fin: { S: 1.6, y: 1.1, z: 5.15, a: 2.6, tau: 0.6, max: 22, wash: 0.6 },
    body: { cda: 0.40, sideS: 7, sideZ: 0.6 },
    engine: { type: 'prop', P: 119000, D: 1.9, ks: 0.6, eta: 0.82, rpmIdle: 650, rpmMax: 2700, bsfc: 8.3e-8 },
    flapNotches: [0, 10, 20, 30], flapTau: 0.55, flapCd: 0.05, ailMax: 17, ailTau: 0.42, trimMax: 8, steerMax: 14, retract: false,
    spd: { vs0: 41, vs1: 48, vfe: 85, vno: 127, vne: 160, vr: 55, vapp: 65, max: 180 }
  },
  wirbel: {
    name: 'Wirbel X-300', desc: 'Kunstflugzeug · Spornrad · 315 PS', massEmpty: 720, fuelMax: 100, I: [1500, 2200, 900],
    wing: { b: 8, y: -0.15, chord: [[0, 1.85], [4, 0.85]], zq: [[0, -0.29], [4, -0.24]], dih: 0.5, inc: 0, wash: 1, a0: 0, stall: 19, cd0: 0.009, cm0: 0, flap: null, ail: [0.9, 3.85] },
    stab: { S: 2.08, b: 2.6, y: 0.2, z: 4.1, inc: 0, a: 3.2, tau: 0.65, max: 26, wash: 0.7, dw: 1 },
    fin: { S: 1.11, y: 0.85, z: 4.25, a: 2.5, tau: 0.65, max: 30, wash: 0.7 },
    body: { cda: 0.23, sideS: 5, sideZ: 0.5 },
    engine: { type: 'prop', P: 235000, D: 2.0, ks: 0.75, eta: 0.84, rpmIdle: 700, rpmMax: 2700, bsfc: 8.3e-8 },
    flapNotches: [0], flapTau: 0, flapCd: 0, ailMax: 25, ailTau: 0.5, trimMax: 6, steerMax: 20, retract: false,
    spd: { vs0: 58, vs1: 58, vfe: 0, vno: 158, vne: 220, vr: 65, vapp: 85, max: 240 }
  },
  zephyr: {
    name: 'Zephyr J-525', desc: 'Business-Jet · 2 × 11 kN · Einziehfahrwerk', massEmpty: 4000, fuelMax: 1400, I: [40000, 55000, 20000],
    wing: { b: 15, y: -0.35, chord: [[0, 2.6], [7.5, 1.0]], zq: [[0, -0.15], [7.5, 0.2]], dih: 5, inc: 1.5, wash: 2.5, a0: -1.8, stall: 17, cd0: 0.0075, cm0: -0.03, flap: [0.85, 4.6], ail: [4.6, 7.1] },
    stab: { S: 6.75, b: 6, y: 3.0, z: 6.5, inc: -1.5, a: 3.9, tau: 0.55, max: 20, wash: 0, dw: 0.45 },
    fin: { S: 5.0, y: 1.8, z: 5.9, a: 2.4, tau: 0.5, max: 22, wash: 0 },
    body: { cda: 0.70, sideS: 16, sideZ: 0.8, gearCda: 0.45 },
    engine: { type: 'jet', T: 22000, tsfc: 1.95e-5 },
    flapNotches: [0, 15, 35], flapTau: 0.42, flapCd: 0.07, ailMax: 18, ailTau: 0.4, trimMax: 9, steerMax: 20, retract: true,
    spd: { vs0: 78, vs1: 92, vfe: 180, vno: 270, vne: 330, vr: 105, vapp: 115, max: 380 }
  },
  kondor: {
    name: 'Kondor A-180', desc: 'Verkehrsflugzeug · 2 × 120 kN · 180 Sitze', massEmpty: 47000, fuelMax: 12000, I: [3.0e6, 4.2e6, 1.3e6],
    wing: { b: 34, y: -1.0, chord: [[0, 6.3], [6, 3.9], [17, 1.5]], zq: [[0, -2.73], [6, -0.27], [17, 4.74]], dih: 6, inc: 2.5, wash: 3, a0: -3.5, stall: 17.5, cd0: 0.0075, cm0: -0.04, flap: [2.0, 12], ail: [12.5, 16.2] },
    stab: { S: 31, b: 12.4, y: 1.1, z: 16.6, inc: -0.5, a: 4.0, tau: 0.55, max: 22, wash: 0, dw: 0.8 },
    fin: { S: 22, y: 4.5, z: 16.2, a: 2.6, tau: 0.5, max: 25, wash: 0 },
    body: { cda: 3.8, sideS: 110, sideZ: 1.5, gearCda: 1.8 },
    engine: { type: 'jet', T: 240000, tsfc: 1.0e-5, lapse: [1.0, 0.4] }, // Mantelstrom: Schub fällt mit der Fahrt stärker ab
    flapNotches: [0, 15, 25, 40], toFlap: 1, flapTau: 0.5, flapCd: 0.08, ailMax: 20, ailTau: 0.4, trimMax: 10, steerMax: 30, retract: true, toMax: 2000,
    spd: { vs0: 110, vs1: 150, vfe: 215, vno: 300, vne: 350, vr: 145, vapp: 140, max: 400 }
  }
};

function buildStrips(cf) {
  const w = cf.wing, half = w.b / 2, S = [];
  let bp = [0, half];
  if (w.flap) bp.push(...w.flap);
  if (w.ail) bp.push(...w.ail);
  bp = [...new Set(bp)].sort((a, b) => a - b);
  const cuts = [];
  for (let i = 0; i < bp.length - 1; i++) { const n = Math.ceil((bp[i + 1] - bp[i]) / 1.4); for (let k = 0; k < n; k++) cuts.push([bp[i] + (bp[i + 1] - bp[i]) * k / n, bp[i] + (bp[i + 1] - bp[i]) * (k + 1) / n]); }
  let area = 0;
  for (const [x0, x1] of cuts) area += 2 * (x1 - x0) * lerpTab(w.chord, (x0 + x1) / 2);
  const AR = w.b * w.b / area, a = 5.73 / (1 + 5.73 / (Math.PI * 0.8 * AR));
  cf.S = area; cf.AR = AR; cf.kInd = 1 / (Math.PI * 0.8 * AR); cf.eps = 2 / (Math.PI * AR);
  for (const sg of [1, -1]) for (const [x0, x1] of cuts) {
    const xm = (x0 + x1) / 2, c = lerpTab(w.chord, xm), d = w.dih * D2R;
    S.push({ kind: 'wing', r: [sg * xm, w.y + xm * Math.tan(1.7 * D2R), lerpTab(w.zq, xm)], S: (x1 - x0) * c, c, n: [-sg * Math.sin(d), Math.cos(d), 0],
      inc: (w.inc - w.wash * xm / half) * D2R, a, a0: w.a0 * D2R, stall: w.stall * D2R, cd0: w.cd0, cm0: w.cm0, sg,
      flap: !!(w.flap && xm > w.flap[0] && xm < w.flap[1]), ail: !!(w.ail && xm > w.ail[0] && xm < w.ail[1]) });
  }
  const t = cf.stab;
  for (const sg of [1, -1]) S.push({ kind: 'stab', r: [sg * t.b / 4, t.y, t.z], S: t.S / 2, c: t.S / t.b, n: [0, 1, 0], inc: t.inc * D2R, a: t.a, a0: 0, stall: 16 * D2R, cd0: 0.009, cm0: 0, wash: t.wash });
  const f = cf.fin;
  S.push({ kind: 'fin', r: [0, f.y, f.z], S: f.S, c: 1, n: [1, 0, 0], inc: 0, a: f.a, a0: 0, stall: 17 * D2R, cd0: 0.009, cm0: 0, wash: f.wash });
  S.push({ kind: 'side', r: [0, 0, cf.body.sideZ], S: cf.body.sideS, c: 1, n: [1, 0, 0], inc: 0, a: 0.45, a0: 0, stall: 25 * D2R, cd0: 0, cm0: 0, wash: 0 });
  return S;
}

class Sim {
  /** meta: gear/hull/prop/engines aus flugsim_models.js. env: { ground(x,z) -> Höhe, wind:{dir(rad, woher), speed, turb} } */
  constructor(type, meta, env) {
    this.type = type; this.cf = JSON.parse(JSON.stringify(TYPES[type])); this.meta = meta; this.env = env;
    this.strips = buildStrips(this.cf);
    const m = this.cf.massEmpty + this.cf.fuelMax;
    this.gear = meta.gear.map(g => ({ p: g.p.slice(), steer: g.steer, brake: g.brake, k: m * G * (g.brake ? 0.5 : 0.3) / 0.11, c: 0, pen: 0 }));
    for (const g of this.gear) g.c = 1.1 * Math.sqrt(g.k * m / 3);
    this.reset({});
  }
  reset(o) {
    const cf = this.cf, hdg = o.hdg || 0;
    this.fuel = o.fuel != null ? o.fuel : cf.fuelMax * 0.8;
    this.om = [0, 0, 0]; this.gust = [0, 0, 0]; this.gustRoll = 0; this.crashed = null; this.time = 0;
    this.flap = o.flap || 0; this.gearPos = o.air && cf.retract && !o.gearDown ? 0 : 1; this.clW = 0; this.onGround = !o.air; this.touch = null; this.maxG = 1;
    this.ap = { on: false, alt: 0, hdg: 0, th: 0, i: 0 }; this.def = { ail: 0, elev: 0, rud: 0 };
    const x = o.x || 0, z = o.z || 0;
    if (o.air) {
      this.q = attitudeQuat(hdg, 2 * D2R, 0);
      this.pos = [x, o.alt, z];
      this.vel = [Math.sin(hdg) * o.speed, 0, -Math.cos(hdg) * o.speed];
      this.n1 = 0.75; this.rpm = cf.engine.rpmMax * 0.85;
    } else {
      const st = this.gear.find(g => g.steer), mn = this.gear.find(g => g.brake);
      const pitch = Math.atan((st.p[1] - mn.p[1]) / (st.p[2] - mn.p[2]));
      this.q = attitudeQuat(hdg, pitch, 0);
      const R = qMat(this.q);
      this.pos = [x, this.env.ground(x, z) - Math.min(...this.gear.map(g => mv(R, g.p)[1])) - 0.09, z];
      this.vel = [0, 0, 0]; this.n1 = 0.25; this.rpm = cf.engine.rpmIdle || 0;
    }
    this.out = {}; this.step(1e-4, { pitch: 0, roll: 0, yaw: 0, throttle: 0, flaps: this.flap, gear: this.gearPos > 0.5, brake: 1, trim: 0 });
  }
  step(dt, c) {
    if (this.crashed) return;
    const cf = this.cf, env = this.env, m = cf.massEmpty + this.fuel, R = qMat(this.q), atm = atmosphere(this.pos[1]);
    const hTer = env.ground(this.pos[0], this.pos[2]), hAgl = this.pos[1] - Math.max(hTer, 0);
    // Wind: Grenzschicht + Böen (Ornstein-Uhlenbeck)
    const w = env.wind || { dir: 0, speed: 0, turb: 0 }, wf = 0.4 + 0.6 * clamp(hAgl / 120, 0, 1);
    const windW = [-Math.sin(w.dir) * w.speed * wf, 0, Math.cos(w.dir) * w.speed * wf];
    const sig = w.turb * (0.5 + 0.5 * wf), kq = Math.sqrt(2 * dt / 1.6);
    for (let i = 0; i < 3; i++) this.gust[i] += -this.gust[i] * dt / 1.6 + sig * kq * randn() * (i === 2 ? 0.6 : 1);
    this.gustRoll += -this.gustRoll * dt / 1.0 + sig * 0.035 * Math.sqrt(2 * dt) * randn();
    const vb = sub(mtv(R, sub(this.vel, windW)), this.gust), om = [this.om[0], this.om[1], this.om[2] + this.gustRoll];
    const Vt = len(vb), mach = Vt / atm.a, alphaB = Math.atan2(-vb[1], -vb[2]), beta = Math.asin(clamp(vb[0] / Math.max(Vt, 1), -1, 1));
    // Autopilot (Höhe + Kurs halten) und Schiebeflug-Automatik
    let pitchIn = c.pitch, rollIn = c.roll, yawIn = c.yaw;
    const fw = mv(R, [0, 0, -1]), rt = mv(R, [1, 0, 0]), up = mv(R, [0, 1, 0]);
    const hdg = Math.atan2(fw[0], -fw[2]), pitch = Math.asin(clamp(fw[1], -1, 1)), bank = Math.atan2(-rt[1], up[1]);
    const ap = this.ap;
    if (ap.on) {
      let he = ap.hdg - hdg; he = Math.atan2(Math.sin(he), Math.cos(he));
      rollIn = clamp(2.2 * (clamp(1.2 * he, -0.44, 0.44) - bank) + 0.9 * om[2], -1, 1);
      const vsT = clamp((ap.alt - this.pos[1]) * 0.12, -5, 5), ve = vsT - this.vel[1];
      ap.th = clamp(ap.th + 0.004 * ve * dt, -0.25, 0.3);
      const pe = ap.th + 0.012 * ve - pitch;
      ap.i = clamp(ap.i + 1.2 * pe * dt, -1, 1);
      pitchIn = clamp(5 * pe - 1.0 * om[0] + ap.i, -1, 1);
    }
    if (c.autoRudder && !this.onGround) yawIn = clamp(yawIn + 3.5 * beta + 0.6 * om[1], -1, 1);
    // Stellglieder
    const act = (cur, tgt, rate) => cur + clamp(tgt - cur, -rate * dt, rate * dt);
    const d = this.def;
    d.ail = act(d.ail, clamp(rollIn, -1, 1), 6); d.elev = act(d.elev, clamp(pitchIn, -1, 1), 6); d.rud = act(d.rud, clamp(yawIn, -1, 1), 6);
    this.flap = act(this.flap, c.flaps, 0.16);
    if (cf.retract) this.gearPos = act(this.gearPos, c.gear || this.onGround ? 1 : 0, 0.18);
    const notch = cf.flapNotches, flapAng = this.flap * notch[notch.length - 1] * D2R, flapFrac = this.flap;
    const dElev = d.elev * cf.stab.max * D2R + c.trim * cf.trimMax * D2R, dAil = d.ail * cf.ailMax * D2R, dRud = d.rud * cf.fin.max * D2R;
    // Triebwerk
    const e = cf.engine, thr = this.fuel > 0 ? clamp(c.throttle, 0, 1) : 0, F = [0, 0, 0], M = [0, 0, 0];
    let thrust = 0, washDv = 0, burn = 0;
    const Vfwd = Math.max(0, -vb[2]);
    if (e.type === 'prop') {
      const rpmT = this.fuel > 0 ? e.rpmIdle + (e.rpmMax - e.rpmIdle) * Math.pow(thr, 0.75) * (0.86 + 0.14 * clamp(Vfwd / 55, 0, 1.2)) : Math.min(1200, Vfwd * 22);
      this.rpm += (rpmT - this.rpm) * clamp(dt / 0.5, 0, 1);
      const P = this.fuel > 0 ? e.P * Math.pow(atm.rho / 1.225, 1.1) * (0.03 + 0.97 * thr) : 0, A = Math.PI * e.D * e.D / 4;
      const Ts = e.ks * Math.cbrt(2 * atm.rho * A * P * P), Tv = e.eta * P / Math.max(Vfwd, 1);
      thrust = P > 0 ? 1 / Math.cbrt(1 / (Ts * Ts * Ts) + 1 / (Tv * Tv * Tv)) : 0;
      thrust -= 0.5 * atm.rho * Vfwd * Vfwd * 0.10 * (1 - thr) * (1 - thr); // Propeller im Leerlauf bremst
      washDv = thrust > 0 ? Math.sqrt(Vfwd * Vfwd + 2 * thrust / (atm.rho * A)) - Vfwd : 0;
      const pp = this.meta.prop || [0, 0, -2];
      F[2] -= thrust; M[0] -= pp[1] * thrust; M[1] += pp[0] * thrust;      // r x F mit F = (0,0,-T)
      M[2] += P / Math.max(this.rpm * 0.1047, 40);                          // Drehmomentreaktion (rollt links)
      M[1] += Math.max(thrust, 0) * (0.045 + 0.22 * e.D * 0.5 * Math.sin(clamp(alphaB, -0.4, 0.4))); // Drall + P-Faktor
      burn = P * e.bsfc;
      this.n1 = this.rpm / e.rpmMax;
    } else {
      const tgt = this.fuel > 0 ? 0.25 + 0.75 * thr : 0.05;
      this.n1 += (tgt - this.n1) * clamp(dt / (1.0 + 2.6 * (1 - this.n1)), 0, 1);
      const xf = clamp((this.n1 - 0.25) / 0.75, 0, 1);
      thrust = e.T * (0.05 + 0.95 * Math.pow(xf, 1.6)) * Math.pow(atm.rho / 1.225, 0.75) * (1 - (e.lapse ? e.lapse[0] : 0.32) * mach + (e.lapse ? e.lapse[1] : 0.15) * mach * mach);
      if (this.fuel <= 0) thrust = 0;
      for (const p of this.meta.engines) { F[2] -= thrust / 2; M[0] -= p[1] * thrust / 2; M[1] += p[0] * thrust / 2; }
      burn = thrust * e.tsfc + 0.02;
      this.rpm = this.n1 * 100;
    }
    this.fuel = Math.max(0, this.fuel - burn * dt);
    // Aerodynamik je Teilfläche
    const hw = hAgl + cf.wing.y, gr = 16 * Math.max(hw, 0.3) / cf.wing.b, ge = gr * gr / (1 + gr * gr);
    const machK = 1 + 22 * Math.pow(Math.max(0, mach - 0.72), 2), eps = cf.eps * this.clW;
    let clSum = 0, sSum = 0, stallMax = -9;
    for (const s of this.strips) {
      const v = add(vb, cross(om, s.r));
      let vf = -v[2] + (s.wash ? washDv * s.wash : 0);
      const vn = dot(v, s.n), V2 = vf * vf + vn * vn;
      if (V2 < 0.01) continue;
      const V = Math.sqrt(V2), q = 0.5 * atm.rho * V2;
      let al = Math.atan2(-vn, vf) + s.inc, shift = 0, cd0 = s.cd0 * machK, stall = s.stall, k = 0.012;
      if (s.kind === 'wing') {
        k = cf.kInd * ge;
        if (s.flap) { shift += cf.flapTau * flapAng; cd0 += cf.flapCd * flapFrac * flapFrac; stall -= 1.5 * D2R * flapFrac; }
        if (s.ail) shift -= s.sg * cf.ailTau * dAil;
      } else if (s.kind === 'stab') { al -= eps * cf.stab.dw * Vfwd / Math.max(vf, 1); // Abwind skaliert mit der freien Anströmung
        shift = -cf.stab.tau * dElev; k = 0.09; }
      else if (s.kind === 'fin') { shift = -cf.fin.tau * dRud; k = 0.1; }
      const wS = 1 / (1 + Math.exp(-(Math.abs(al) - stall) / (1.6 * D2R)));
      const clLin = s.a * (al - s.a0 + shift), sa = Math.sin(al);
      const cl = (1 - wS) * clLin + wS * 1.1 * Math.sin(2 * al), cdv = cd0 + (1 - wS) * k * clLin * clLin + wS * 2.0 * sa * sa;
      const qS = q * s.S, L = qS * cl / V, Dg = qS * cdv / V;
      // Auftrieb senkrecht zur lokalen Anströmung, Widerstand entgegen
      const f = [s.n[0] * vf * L - s.n[0] * vn * Dg, s.n[1] * vf * L - s.n[1] * vn * Dg, vn * L + vf * Dg];
      F[0] += f[0]; F[1] += f[1]; F[2] += f[2];
      const t = cross(s.r, f); M[0] += t[0] + s.cm0 * (1 + 1.2 * (s.flap ? flapFrac : 0)) * qS * s.c; M[1] += t[1]; M[2] += t[2];
      if (s.kind === 'wing') { clSum += (1 - wS) * clLin * s.S; sSum += s.S; stallMax = Math.max(stallMax, Math.abs(al) - stall); }
    }
    if (sSum > 0) this.clW += (clSum / sSum - this.clW) * clamp(dt / 0.08, 0, 1);
    const cda = cf.body.cda * machK + (cf.body.gearCda || 0) * this.gearPos, qd = 0.5 * atm.rho * Vt * cda;
    F[0] -= qd * vb[0]; F[1] -= qd * vb[1]; F[2] -= qd * vb[2];
    // Fahrwerk und Rumpfkontakt (Weltachsen)
    const Fw = [0, -m * G, 0];
    let ground = false;
    const hit = why => { if (!this.crashed) this.crashed = why; };
    if (this.gearPos > 0.98) for (const g of this.gear) {
      const rw = mv(R, g.p), px = this.pos[0] + rw[0], pz = this.pos[2] + rw[2], hg = env.ground(px, pz);
      g.pen = Math.max(hg, 0) - (this.pos[1] + rw[1]);
      if (g.pen <= 0) { g.pen = 0; continue; }
      if (hg < 0) { hit('Wasserung – das Flugzeug ist versunken'); break; }
      const vp = add(this.vel, mv(R, cross(this.om, g.p)));
      const N = Math.max(0, g.k * g.pen - g.c * vp[1]);
      if (g.pen > 0.42 || N > m * G * 5.5) { hit('Fahrwerk gebrochen – zu harte Landung'); break; }
      ground = true;
      const st = g.steer ? (g.p[2] < 0 ? -1 : 1) * d.rud * cf.steerMax * D2R / (1 + Math.hypot(this.vel[0], this.vel[2]) / 22) : 0;
      let fd = mv(R, [Math.sin(-st), 0, -Math.cos(st)]); fd[1] = 0; const fl = len(fd) || 1; fd = mul(fd, 1 / fl);
      const lt = [-fd[2], 0, fd[0]], vl = dot(vp, fd), vs = dot(vp, lt);
      const Fl = -N * (0.022 + 0.55 * clamp(c.brake, 0, 1) * g.brake) * Math.tanh(vl / 0.35), Fs = -N * 0.85 * Math.tanh(vs / 1.1);
      const fg = [fd[0] * Fl + lt[0] * Fs, N, fd[2] * Fl + lt[2] * Fs];
      Fw[0] += fg[0]; Fw[1] += fg[1]; Fw[2] += fg[2];
      const t = cross(g.p, mtv(R, fg)); M[0] += t[0]; M[1] += t[1]; M[2] += t[2];
    }
    for (const h of this.meta.hull) {
      const rw = mv(R, h), hg = env.ground(this.pos[0] + rw[0], this.pos[2] + rw[2]);
      if (this.pos[1] + rw[1] < Math.max(hg, 0)) hit(hg < 0 ? 'Wasserung – das Flugzeug ist versunken' : this.gearPos < 0.98 && hAgl < 3 && Math.abs(bank) < 0.3 ? 'Bauchlandung – Fahrwerk nicht ausgefahren' : 'Bodenberührung – Absturz');
    }
    if (ground && !this.onGround && this.time > 1) this.touch = { vs: -this.vel[1], ias: Vt * Math.sqrt(atm.rho / 1.225), bank, pitch, x: this.pos[0], z: this.pos[2], t: this.time };
    this.onGround = ground;
    // Integration (halb-implizit)
    const Fb = mv(R, F), I = cf.I, o = this.om;
    const acc = [(Fb[0] + Fw[0]) / m, (Fb[1] + Fw[1]) / m, (Fb[2] + Fw[2]) / m];
    this.vel = add(this.vel, mul(acc, dt));
    this.pos = add(this.pos, mul(this.vel, dt));
    o[0] += (M[0] - (I[2] - I[1]) * o[1] * o[2]) / I[0] * dt;
    o[1] += (M[1] - (I[0] - I[2]) * o[2] * o[0]) / I[1] * dt;
    o[2] += (M[2] - (I[1] - I[0]) * o[0] * o[1]) / I[2] * dt;
    const q = this.q, dq = qMul(q, [o[0], o[1], o[2], 0]);
    for (let i = 0; i < 4; i++) q[i] += 0.5 * dq[i] * dt;
    const ql = Math.hypot(q[0], q[1], q[2], q[3]); for (let i = 0; i < 4; i++) q[i] /= ql;
    this.time += dt;
    // Anzeigen
    const sf = mtv(R, [acc[0], acc[1] + G, acc[2]]), gLoad = sf[1] / G;
    this.maxG = Math.max(this.maxG, Math.abs(gLoad));
    this.out = { ias: Vt * Math.sqrt(atm.rho / 1.225) * KT, tas: Vt * KT, gs: Math.hypot(this.vel[0], this.vel[2]) * KT, mach, alt: this.pos[1] * FT, agl: hAgl * FT, vs: this.vel[1] * FT * 60,
      hdg: (hdg / D2R + 360) % 360, pitch, bank, alpha: alphaB, beta, ball: Math.atan2(sf[0], Math.max(sf[1], 0.5)), turn: -mv(R, this.om)[1], g: gLoad,
      stallWarn: stallMax > -3.5 * D2R && !ground && Vt > 8, stalled: stallMax > 0, rpm: this.rpm, n1: this.n1, thrust, fuel: this.fuel, flap: this.flap, flapDeg: flapAng / D2R, gear: this.gearPos, onGround: ground,
      dElev, dAil, dRud, flapAng, mass: m };
  }
}

const api = { Sim, TYPES, atmosphere, attitudeQuat, KT, FT, D2R };
root.FlugPhysik = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;

// ---------- Selbsttest (node games/flugsim_physics.js) ----------
if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  const assert = require('assert');
  global.window = {};
  require('./models/flugsim_models.js');
  const env = { ground: () => 100, wind: { dir: 0, speed: 0, turb: 0 } };
  const run = (sim, secs, ctl) => { for (let i = 0; i < secs * 240 && !sim.crashed; i++) sim.step(1 / 240, typeof ctl === 'function' ? ctl(sim) : ctl); };
  for (const type of Object.keys(TYPES)) {
    const meta = window.FLUGSIM_MODELS.aircraft[type].meta, sp = TYPES[type].spd;
    const base = { pitch: 0, roll: 0, yaw: 0, throttle: 0, flaps: 0, gear: true, brake: 0, trim: 0, autoRudder: true };
    // 1) Stand am Boden: bleibt stehen, bricht nicht
    let s = new Sim(type, meta, env);
    s.reset({}); run(s, 8, { ...base, brake: 1 });
    assert(!s.crashed, type + ' ground: ' + s.crashed); assert(len(s.vel) < 0.3, type + ' rolls away ' + len(s.vel));
    const restPitch = s.out.pitch / D2R;
    // 2) Start: Vollgas, bei Vr ziehen
    const cfT = TYPES[type], toFlap = cfT.flapNotches[cfT.toFlap || 0] / (cfT.flapNotches[cfT.flapNotches.length - 1] || 1);
    s.reset({ flap: toFlap }); let dist = null;
    run(s, 70, sm => { if (dist == null && !sm.onGround && sm.time > 2) dist = Math.hypot(sm.pos[0], sm.pos[2]);
      const he = Math.atan2(Math.sin(-sm.out.hdg * D2R), Math.cos(sm.out.hdg * D2R));
      return { ...base, throttle: 1, flaps: toFlap, autoRudder: false, yaw: clamp(he * 6 + sm.om[1] * 2, -1, 1), roll: clamp(-sm.out.bank * 3, -1, 1), gear: sm.out.agl < 50,
        pitch: sm.out.ias > sp.vr ? clamp((8 * D2R - sm.out.pitch) * 4 - sm.om[0], -1, 1) : (type === 'wirbel' ? -0.2 : 0) }; });
    assert(!s.crashed, type + ' takeoff: ' + s.crashed); assert(dist != null && dist < (cfT.toMax || 1100), type + ' takeoff roll ' + dist);
    assert(s.out.agl > 300, type + ' climb ' + s.out.agl);
    const climb = s.out.vs;
    // 3) Reiseflug mit Autopilot: Höhe halten, Höchstgeschwindigkeit plausibel
    s.reset({ air: true, alt: 1000, speed: sp.vno / KT * 0.8 }); s.ap.on = true; s.ap.alt = 1000; s.ap.hdg = 0;
    run(s, 120, { ...base, throttle: 1, gear: false });
    assert(!s.crashed && Math.abs(s.pos[1] - 1000) < 25, type + ' cruise alt ' + s.pos[1] + ' ' + s.crashed);
    const vmax = s.out.ias;
    // 4) Überziehgeschwindigkeit: Leerlauf, Höhe halten bis es nicht mehr geht
    const stallOf = flaps => { s.reset({ air: true, alt: 1500, speed: sp.vapp / KT * 1.2 }); s.ap.on = true; s.ap.alt = 1500; s.ap.hdg = 0; let v = 999;
      run(s, 90, sm => { if (sm.time > 8 && sm.vel[1] < -4 && v === 999) v = sm.out.ias; return { ...base, flaps, gear: flaps > 0 }; }); return v; };
    const vs1 = stallOf(0), vs0 = stallOf(1);
    console.log(type.padEnd(7), 'Standwinkel', restPitch.toFixed(1) + '°', '| Startrollstrecke', dist.toFixed(0), 'm | Steigen', climb.toFixed(0), 'ft/min | Vmax', vmax.toFixed(0), 'kt | Vs1', vs1.toFixed(0), 'kt | Vs0', vs0.toFixed(0), 'kt');
    assert(vmax > sp.vno * 0.85 && vmax < sp.vne * 1.1, type + ' vmax ' + vmax);
    assert(vs1 > sp.vs1 * 0.8 && vs1 < sp.vs1 * 1.25, type + ' vs1 ' + vs1);
    assert(vs0 <= vs1 + 1, type + ' flaps must lower stall speed');
  }
  console.log('Flugphysik-Selbsttest OK');
}
})(typeof window !== 'undefined' ? window : globalThis);
