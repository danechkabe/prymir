// Малюнки манікюру в координатах нігтя: x 0..w зліва направо, y 0 = кутикула … h = вільний край (кінчик угору на екрані = вправо збігається).
// drawArt(опис, {ar, uv, seed, finger, w, Km}) -> { w, h, rgb (лінійний колір), op (покриття), cov, metal, spark, rough, roughMap, bump, gloss }
const lin1 = v => v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
const cap = v => v < 0.55 ? v : 0.55 + (v - 0.55) * 0.76;      // найбіліший лак відбиває ~0.88
const cap3 = c => { const m = Math.max(c[0], c[1], c[2], 1e-4), k = cap(m) / m; return [c[0] * k, c[1] * k, c[2] * k]; };       // відтінок не змінюється: рожевий нюд не сіріє
export const linHex = h => { const v = parseInt(h.slice(1), 16); return cap3([lin1(v >> 16), lin1(v >> 8 & 255), lin1(v & 255)]); };
const TAU = Math.PI * 2, clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x, sst = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }, mix = (a, b, k) => a + (b - a) * k;
const rng = seed => { let s = (seed * 2654435761 + 1013904223) >>> 0 || 1; const f = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; f(); f(); return f; };
const hash = (x, y, s) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s + 7, 1274126177) | 0; h = Math.imul(h ^ (h >>> 13), 1103515245); h ^= h >>> 15; h = Math.imul(h, 2246822519); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };
const vn = (x, y, s) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, a = f * f * (3 - 2 * f), b = g * g * (3 - 2 * g); return mix(mix(hash(i, j, s), hash(i + 1, j, s), a), mix(hash(i, j + 1, s), hash(i + 1, j + 1, s), a), b); };
const fbm = (x, y, s, o = 4) => { let v = 0, a = 0.5, t = 0; for (let k = 0; k < o; k++) { v += a * vn(x, y, s + k * 13); t += a; x = x * 2.03 + 17.1; y = y * 2.03 + 9.2; a *= 0.5; } return v / t; };
const bell = x => Math.exp(-x * x);
const mixG = (a, b, k) => a.map((v, i) => Math.pow(mix(Math.pow(v, 1 / 2.2), Math.pow(b[i], 1 / 2.2), k), 2.2));   // змішування «на око»
const AW = 224;
const cvs = (w, h) => { const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d', { willReadFrequently: true }); x.lineCap = x.lineJoin = 'round'; return x; };
const grab = x => x.getImageData(0, 0, x.canvas.width, x.canvas.height).data;

export function drawArt(s, c) {
  const f = ART[s.art || 'plain'] || ART.plain, ar = clamp(c.ar, 0.6, 3.2), w = AW, h = Math.round(AW * ar), g = { ...c, w, h, px: c.w, r: rng(c.seed + 3), poly: c.uv.map(([u, v]) => [u * w, v * h]) };
  const o = { w, h, gloss: 1, rough: s.finish === 'matte' ? 1 : 0, op: 1, ...f(s, g) }; if (o.rgb.length !== 3 && o.rgb.length !== w * h * 3) throw new Error('art ' + s.art); return o;
}
const plane = (w, h, col) => { const a = new Float32Array(w * h * 3); for (let i = 0; i < w * h; i++) { a[i * 3] = col[0]; a[i * 3 + 1] = col[1]; a[i * 3 + 2] = col[2]; } return a; };
// накласти намальоване на полотні поверх кольору: альфа полотна -> і колір, і покриття
function over(x, col, op0) { const D = grab(x), n = D.length / 4, rgb = new Float32Array(n * 3), op = new Float32Array(n); for (let i = 0; i < n; i++) { const a = D[i * 4 + 3] / 255, q = cap3([lin1(D[i * 4]), lin1(D[i * 4 + 1]), lin1(D[i * 4 + 2])]); for (let k = 0; k < 3; k++) { const v = q[k]; rgb[i * 3 + k] = op0 < 1 ? (col[k] * op0 * (1 - a) + v * a) / (op0 * (1 - a) + a + 1e-6) : col[k] * (1 - a) + v * a; } op[i] = op0 * (1 - a) + a; } return { rgb, op }; }
// Вільний край нігтя: нахил s (px на половину ширини) і найдальша точка h. На фото під кутом край скошений, і лінія френчу мусить іти вздовж нього, а не поперек осі
function freeEdge(g) {
  const { w, h, poly: P } = g, n = P.length, B = [];
  for (let i = 0; i <= 12; i++) { const U = (i / 6 - 1) * 0.66, x = (U + 1) / 2 * w; let m = -1; for (let k = 0; k < n; k++) { const a = P[k], b = P[(k + 1) % n]; if ((a[0] <= x) !== (b[0] <= x)) m = Math.max(m, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])); } if (m > h * 0.45) B.push([U, m]); }
  if (B.length < 6) return { s: 0, h }; let a = 0, b = 0, c = 0, d = 0; for (const [u, y] of B) { a += u; b += y; } a /= B.length; b /= B.length; for (const [u, y] of B) { c += (u - a) * (y - b); d += (u - a) ** 2; }
  const k = c / d, s = Math.sign(k) * Math.min(0.55 * w, Math.max(0, Math.abs(k) - 0.02 * w)); return { s, h: Math.min(h, Math.max(...B.map(([u, y]) => y - s * u))) };
}
function distMap(g, vmin) { const { w, h, poly: P } = g, n = P.length, D = new Float32Array(w * h).fill(1e3); for (let j = Math.floor(h * vmin); j < h; j++) for (let i = 0; i < w; i++) { let d = 1e9; for (let k = 0; k < n; k += 2) { const a = P[k], b = P[(k + 2) % n], ex = b[0] - a[0], ey = b[1] - a[1], px = i + 0.5 - a[0], py = j + 0.5 - a[1], t = clamp((px * ex + py * ey) / (ex * ex + ey * ey + 1e-9)), q = (px - ex * t) ** 2 + (py - ey * t) ** 2; if (q < d) d = q; } D[j * w + i] = Math.sqrt(d); } return D; }
const blob = (x, cx, cy, r, R, k = 9, j = 0.22) => { const p = []; const a0 = R() * TAU; for (let i = 0; i < k; i++) { const a = a0 + i / k * TAU, q = r * (1 - j + 2 * j * R()); p.push([cx + Math.cos(a) * q, cy + Math.sin(a) * q]); } x.beginPath(); for (let i = 0; i < k; i++) { const a = p[i], b = p[(i + 1) % k], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; if (!i) x.moveTo((p[k - 1][0] + a[0]) / 2, (p[k - 1][1] + a[1]) / 2); x.quadraticCurveTo(a[0], a[1], m[0], m[1]); } x.closePath(); };

// Блискітки: клітинки Вороного, кожна дзеркальце зі своїм нахилом; спалахує там, де на нігті світло
function glit(g, { cell, tint, seed, base = 0.1, amp = 0.75, flash = 0.02, gain = 0.3, holo = 0.25, fill = 1, power = 1.6 }) {
  const { w, h, Km } = g, rgb = new Float32Array(w * h * 3), sp = new Float32Array(w * h), al = new Float32Array(w * h);
  const kb = (x, y) => { if (!Km) return 0; const u = clamp(Km.mir ? 1 - x / w : x / w, 0, 0.999), v = clamp(y / h, 0, 0.999); return Km.a[(v * Km.h | 0) * Km.w + (u * Km.w | 0)]; };
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const X = i / cell, Y = j / cell, a = Math.floor(X), b = Math.floor(Y); let d = 9, d2 = 9, ix = 0, iy = 0;
    for (let q = -1; q < 2; q++) for (let p = -1; p < 2; p++) { const cx = a + p, cy = b + q, dx = cx + hash(cx, cy, seed) - X, dy = cy + hash(cx, cy, seed + 1) - Y, z = dx * dx + dy * dy; if (z < d) { d2 = d; d = z; ix = cx; iy = cy; } else if (z < d2) d2 = z; }
    const r = hash(ix, iy, seed + 2), t = hash(ix, iy, seed + 3), m = hash(ix, iy, seed + 4), k = j * w + i; if (m > fill || (fill < 1 && Math.sqrt(d) > 0.52)) continue;
    const edge = sst(0, 0.12, Math.sqrt(d2) - Math.sqrt(d)), pf = flash + gain * Math.min(1, kb(ix * cell, iy * cell) / 0.22), on = t < pf ? (0.5 + 1.5 * hash(ix, iy, seed + 5)) * power : 0, br = (base + amp * r * r) * (0.55 + 0.45 * edge), hu = hash(ix, iy, seed + 6) * TAU;
    for (let c = 0; c < 3; c++) rgb[k * 3 + c] = tint[c] * br * (1 + holo * Math.cos(hu + c * 2.09)); sp[k] = on * edge; al[k] = 1;
  }
  return { rgb, sp, al };
}

const heartPath = (x, cx, cy, r, tilt) => { x.save(); x.translate(cx, cy); x.rotate(tilt); x.beginPath(); x.moveTo(0, -0.55 * r); x.bezierCurveTo(-0.2 * r, -1.15 * r, -1.15 * r, -1.05 * r, -1.08 * r, -0.2 * r); x.bezierCurveTo(-1.0 * r, 0.42 * r, -0.28 * r, 0.72 * r, 0, 1.12 * r); x.bezierCurveTo(0.28 * r, 0.72 * r, 1.0 * r, 0.42 * r, 1.08 * r, -0.2 * r); x.bezierCurveTo(1.15 * r, -1.05 * r, 0.2 * r, -1.15 * r, 0, -0.55 * r); x.closePath(); x.restore(); };

const ART = {
  plain: s => ({ rgb: s.rgb || linHex(s.color), op: s.op ?? 1 }),

  // Френч: лінія «усмішки», боки спускаються до кутикули
  french(s, g) {
    const { w, h, r } = g, x = cvs(w, h), ar = h / w, T = (s.tipLen ?? (ar < 1.3 ? 0.15 + 0.13 * sst(0.8, 1.3, ar) : clamp(0.28 + 0.15 * (ar - 1.3), 0.28, 0.55))) * w, d = (s.smile ?? 0.07 + 0.13 * sst(0.85, 1.4, ar)) * w, sk = (r() - 0.5) * 0.02 * w, P = [], fe = freeEdge(g);
    for (let i = 0; i <= 40; i++) { const U = i / 20 - 1; P.push([(U + 1) / 2 * w, fe.h - T - d * Math.pow(Math.abs(U), 2.1) + (sk + fe.s) * U]); }
    x.fillStyle = s.tip; x.filter = 'blur(0.8px)'; x.beginPath(); x.moveTo(-9, P[0][1] - 3); P.forEach(p => x.lineTo(...p)); x.lineTo(w + 9, P[40][1] - 3); x.lineTo(w + 9, h + 20); x.lineTo(-9, h + 20); x.fill(); x.filter = 'none';
    const o = over(x, linHex(s.color), s.op ?? 0.72); if (s.line) Object.assign(o, liner(g, P, s.line, o)); return o;
  },
  // Тонкий френч: смужка рівно вздовж контуру вільного краю
  micro(s, g) {
    const { w, h } = g, D = distMap(g, 0.45), t = (s.width ?? 0.07) * w, c = linHex(s.color), q = linHex(s.tip), o0 = s.op ?? 0.72, rgb = plane(w, h, c), op = new Float32Array(w * h).fill(o0), N = new Float32Array(w * h), e = Math.max(2, Math.round(0.05 * w));
    for (let j = Math.floor(h * 0.45); j < h; j++) for (let i = 0; i < w; i++) { const y0 = Math.max(0, j - e), y1 = Math.min(h - 1, j + e), x0 = Math.max(0, i - e), x1 = Math.min(w - 1, i + e), gy = (D[y0 * w + i] - D[y1 * w + i]) / (y1 - y0), gx = (D[j * w + x1] - D[j * w + x0]) / (x1 - x0); N[j * w + i] = gy / (Math.hypot(gx, gy) + 1e-6); }      // куди дивиться край: 1 — уперед, 0 — вбік
    for (let j = Math.floor(h * 0.45); j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i, tt = t * sst(0.12, 0.80, N[k]) * sst(0.45, 0.62, j / h), a = sst(0.9, -0.9, D[k] - tt) * sst(0.4, 1.4, tt); if (a) { op[k] = o0 * (1 - a) + a; for (let z = 0; z < 3; z++) rgb[k * 3 + z] = (c[z] * o0 * (1 - a) + q[z] * a) / op[k]; } }
    return { rgb, op };
  },
  // Прозорий кінчик: склоподібний край, крізь нього видно своє; межа тонкою лінією
  clear(s, g) {
    const { w, h } = g, T = (s.tipLen ?? clamp(0.30 + 0.16 * (h / w - 1), 0.26, 0.6)) * w, d = 0.2 * w, D = distMap(g, 0.3), fe = freeEdge(g), c = linHex(s.color), ln = linHex(s.tip || '#ffffff'), rgb = plane(w, h, c), op = new Float32Array(w * h), cov = new Float32Array(w * h), o0 = s.op ?? 0.75;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i, U = i / w * 2 - 1, e = j - (fe.h + fe.s * U - T - d * Math.pow(Math.abs(U), 2.1)), t = sst(-0.8, 0.8, e), rimE = t * bell((D[k] - 0.014 * w) / (0.014 * w)) * sst(0.55, 0.8, j / h), a = rimE * 0.42; cov[k] = 1 - t * (1 - Math.max(0.05, a)); op[k] = mix(o0, 1, Math.max(t, a)); for (let z = 0; z < 3; z++) rgb[k * 3 + z] = mix(c[z], mix([0.80, 0.84, 0.88][z], ln[z], Math.min(1, a * 2)), Math.max(t, a)); }
    return { rgb, op, cov, gloss: 1.1 };
  },
  ombre(s, g) {
    const { w, h } = g, fe = freeEdge(g), a = linHex(s.color), b = linHex(s.to), rgb = new Float32Array(w * h * 3), op = new Float32Array(w * h), [p, q] = s.range || [0.22, 0.86], oa = s.op ?? 0.75, ob = s.op2 ?? 0.97;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i, U = i / w * 2 - 1, t = sst(p, q, (j - (fe.s * U + fe.h - h) * j / h) / h + 0.07 * U * U + 0.05 * (fbm(i / 60, j / 60, g.seed) - 0.5)), m = mixG(a, b, t); rgb[k * 3] = m[0]; rgb[k * 3 + 1] = m[1]; rgb[k * 3 + 2] = m[2]; op[k] = mix(oa, ob, t); }
    return { rgb, op };
  },
  glitter(s, g) {
    const { w, h, seed } = g, t = linHex(s.color), k = clamp(1.6 * w / g.px / 3.7, 0.8, 1.7), A = glit(g, { cell: 3.3 * k, tint: t, seed, base: 0.16, amp: 0.8, flash: 0.035, gain: 0.32, holo: s.holo ?? 0.18, power: 1.5 }), B = glit(g, { cell: 8.5 * k, tint: t, seed: seed + 50, base: 0.3, amp: 0.9, flash: 0.05, gain: 0.4, holo: (s.holo ?? 0.18) * 1.6, fill: 0.3, power: 1.7 });
    const n = w * h; let under = linHex(s.under || s.color); for (let i = 0; i < n; i++) if (B.al[i]) { for (let c = 0; c < 3; c++) A.rgb[i * 3 + c] = B.rgb[i * 3 + c]; A.sp[i] = B.sp[i]; }
    let op = 1; if (s.fade) { op = new Float32Array(n); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) op[j * w + i] = sst(s.fade[0], s.fade[1], j / h + 0.25 * (hash(i >> 2, j >> 2, seed) - 0.5)); for (let i = 0; i < n; i++) A.sp[i] *= op[i]; }
    return { rgb: A.rgb, spark: A.sp, op, gloss: 1.7 };
  },
  // Поталь: рвані клаптики зім'ятої фольги
  foil(s, g) {
    const { w, h, seed } = g, c = linHex(s.color), f = linHex(s.foil || '#f2c25a'), rgb = plane(w, h, c), o0 = s.op ?? 0.85, op = new Float32Array(w * h).fill(o0), metal = new Float32Array(w * h), a0 = seed % 7 * 0.9, dx = Math.cos(a0), dy = Math.sin(a0);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const X = i / w, Y = j / w, wx = fbm(X * 7, Y * 7, seed + 5) - 0.5, wy = fbm(X * 7, Y * 7, seed + 9) - 0.5, b = 0.24 * ((X - 0.5) * dx + (Y / (h / w) - 0.5) * dy), m = fbm(X * 3.6 + wx * 0.7, Y * 3.6 + wy * 0.7, seed, 5) + b, cr = Math.abs(fbm(X * 9 + wx, Y * 9 + wy, seed + 21, 3) - 0.5), k = j * w + i, a = sst(0.565, 0.58, m) * sst(0.008, 0.02, cr); if (!a) continue;
      const z = 0.5 + 1.9 * Math.pow(Math.abs(fbm(X * 15 + wx * 2, Y * 15 + wy * 2, seed + 33, 3) * 2 - 1) * 1.9, 1.1); op[k] = o0 * (1 - a) + a; for (let q = 0; q < 3; q++) rgb[k * 3 + q] = (c[q] * o0 * (1 - a) + Math.pow(f[q], z < 1 ? 1 + 0.55 * (1 - z) : 1 / (1 + 0.5 * (z - 1))) * z * a) / op[k]; metal[k] = a * 0.7;
    }
    return { rgb, op, metal };
  },
  chrome: s => ({ rgb: linHex(s.color || '#e4e6ea'), metal: 1, gloss: 1 }),
  // Манікюр зі зразка (ref.js): чистий колір без світла, лінійний; рядок 0 = кутикула
  tex(s, g) {
    const { w, h } = g, t = s.tex, rgb = new Float32Array(w * h * 3);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const x = clamp((((i + 0.5) / w - 0.5) / 1.06 + 0.5) * t.w - 0.5, 0, t.w - 1.001), y = clamp((j + 0.5) / h * t.h - 0.5, 0, t.h - 1.001), a = x | 0, b = y | 0, f = x - a, q = y - b, p = (b * t.w + a) * 3, z = p + t.w * 3, k = (j * w + i) * 3; const v = cap3([0, 1, 2].map(c => (t.rgb[p + c] * (1 - f) + t.rgb[p + 3 + c] * f) * (1 - q) + (t.rgb[z + c] * (1 - f) + t.rgb[z + 3 + c] * f) * q)); for (let c = 0; c < 3; c++) rgb[k + c] = v[c]; }
    return { rgb };
  },
  // Свій візерунок: верх картинки = кінчик нігтя
  image(s, g) {
    const { w, h } = g, x = cvs(w, h), I = s.image, iw = I.naturalWidth || I.width, ih = I.naturalHeight || I.height; let sw = iw, sh = iw * h / w; if (sh > ih) { sh = ih; sw = ih * w / h; }
    x.translate(0, h); x.scale(1, -1); x.drawImage(I, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, w, h); return over(x, linHex('#f4ece6'), 1);
  },
  // Котяче око: оксамитова смуга світла впоперек, магнітні частинки
  cateye(s, g) {
    const { w, h, seed } = g, c = linHex(s.color), b = linHex(s.band), rgb = new Float32Array(w * h * 3), an = (s.angle ?? 62) * Math.PI / 180, nx = Math.sin(an), ny = -Math.cos(an), cx = 0.5 * w, cy = 0.52 * h;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const d = ((i - cx) * nx * 0.8 + (j - cy) * ny * -1) / w + 0.05 * Math.sin((i + j) / w * 3), l = ((i - cx) * -ny + (j - cy) * nx) / h, e = 1 - 0.55 * Math.min(1, l * l * 3.2), n = 0.72 + 0.56 * hash(i >> 1, j >> 1, seed) * (0.5 + hash(i, j, seed + 3)), t = clamp((Math.exp(-((d / 0.085) ** 2)) * 0.95 + Math.exp(-((d / 0.27) ** 2)) * 0.34) * e * n); const k = (j * w + i) * 3; for (let q = 0; q < 3; q++) rgb[k + q] = c[q] * (0.75 + 0.5 * n) * (1 - t) + b[q] * t; }
    return { rgb, gloss: 1.5 };
  },
  hearts(s, g) {
    const { w, h, r } = g, x = cvs(w, h), L = [[[0.5, 0.56, 0.24]], [[0.36, 0.42, 0.15], [0.62, 0.68, 0.19]], [[0.3, 0.3, 0.11], [0.66, 0.46, 0.14], [0.38, 0.68, 0.17]], [[0.5, 0.62, 0.21], [0.27, 0.36, 0.1], [0.72, 0.33, 0.1]], [[0.5, 0.55, 0.2]]][(s.pat ?? g.finger) % 5];
    x.fillStyle = s.tip; for (const [u, v, q] of L) { heartPath(x, (u + (r() - 0.5) * 0.04) * w, (v + (r() - 0.5) * 0.03) * h, q * w * 0.78, Math.PI + (r() - 0.5) * 0.4); x.fill(); } return over(x, linHex(s.color), s.op ?? 0.86);
  },
  leopard(s, g) {
    const { w, h, r } = g, x = cvs(w, h), st = 0.285 * w, pt = []; for (let j = -1; j < h / (st * 0.86) + 1; j++) for (let i = -1; i < 5; i++) pt.push([(i + (j & 1) * 0.5 + 0.35 * (r() - 0.5)) * st, (j + 0.35 * (r() - 0.5)) * st * 0.86, r()]);
    for (const [a, b, q] of pt) { const R = st * (0.23 + 0.09 * q); x.fillStyle = s.spot; blob(x, a, b, R, r, 8, 0.18); x.fill(); const n = 2 + (r() * 2 | 0), a0 = r() * TAU; x.strokeStyle = x.fillStyle = s.dark; for (let k = 0; k < n; k++) { const s0 = a0 + k * TAU / n, le = TAU / n * (0.5 + 0.22 * r()); for (let t = 0; t <= 1; t += 0.09) { const an = s0 + le * t, q2 = R * (1.08 + 0.12 * Math.sin(t * 5 + k)), wd = st * (0.045 + 0.05 * Math.sin(Math.PI * clamp(t * 0.86 + 0.1)) * (0.8 + 0.5 * r())); x.beginPath(); x.arc(a + Math.cos(an) * q2, b + Math.sin(an) * q2, wd, 0, TAU); x.fill(); } } if (r() < 0.45) { blob(x, a + st * 0.5, b + st * 0.06, st * 0.06, r, 6, 0.3); x.fill(); } }
    return over(x, linHex(s.color), s.op ?? 0.95);
  },
  snake(s, g) {
    const { w, h, seed } = g, x = cvs(w, h), sx = 0.125 * w, sy = 0.098 * w; x.fillStyle = s.dark; x.fillRect(0, 0, w, h);
    const tone = (a, b) => { const m = fbm(a / w * 2.6, b / w * 2.2, seed, 3), e = fbm(a / w * 9, b / w * 9, seed + 8, 2); return m > 0.56 ? [s.dark, 0.62 + 0.3 * e] : m > 0.47 ? [s.mid, 1] : [s.color, 1]; };
    for (let j = -1; j < h / sy + 1; j++) for (let i = -1; i < 10; i++) { const a = (i + (j & 1) * 0.5) * sx, b = j * sy, [c, al] = tone(a, b); x.save(); x.translate(a, b); x.beginPath(); x.moveTo(0, -sy * 0.93); x.quadraticCurveTo(sx * 0.3, -sy * 0.5, sx * 0.44, 0); x.quadraticCurveTo(sx * 0.3, sy * 0.5, 0, sy * 0.93); x.quadraticCurveTo(-sx * 0.3, sy * 0.5, -sx * 0.44, 0); x.quadraticCurveTo(-sx * 0.3, -sy * 0.5, 0, -sy * 0.93); x.fillStyle = c === s.dark ? s.mid : c; x.globalAlpha = c === s.dark ? 1 - al : al; x.fill(); x.globalAlpha = 0.35; x.fillStyle = '#ffffff'; x.beginPath(); x.ellipse(-sx * 0.05, -sy * 0.15, sx * 0.13, sy * 0.3, 0, 0, TAU); if (c !== s.dark) x.fill(); x.restore(); }
    return { ...over(x, linHex(s.color), 1), gloss: 1.8 };
  },
  // Мармур: дві-три довгі жилки по діагоналі, збоку димка, рідкі відгалуження під гострим кутом
  marble(s, g) {
    const { w, h, r, seed } = g, x = cvs(w, h), dir = seed & 1 ? 1 : -1, nv = h > 1.55 * w ? 3 : 2; x.fillStyle = s.vein;
    const path = (px, py, a, len, sd, amp) => { const P = []; for (let d = 0; d <= len; d += 0.02 * w) { const o = (fbm(d / w * 1.3 + sd, 3.1, seed + 5, 2) - fbm(sd, 3.1, seed + 5, 2)) * amp * w + (fbm(d / w * 6 + sd, 9.7, seed + 6, 3) - 0.5) * 0.085 * w; P.push([px + Math.cos(a) * d - Math.sin(a) * o, py + Math.sin(a) * d + Math.cos(a) * o]); } return P; };
    const ribbon = (P, wd, al, fade, sd, off = 0) => { const A = [], B = [], n = P.length; P.forEach((p, i) => { const q = P[Math.min(n - 1, i + 1)], o = P[Math.max(0, i - 1)], dx = q[0] - o[0], dy = q[1] - o[1], l = Math.hypot(dx, dy) || 1, k = wd * (0.22 + 1.15 * vn(i * 0.11, sd, seed + 9)) * (fade ? 1 - 0.9 * i / n : 1) / 2; A.push([p[0] - dy / l * (off + k), p[1] + dx / l * (off + k)]); B.push([p[0] - dy / l * (off - k), p[1] + dx / l * (off - k)]); }); x.globalAlpha = al; x.beginPath(); A.concat(B.reverse()).forEach((p, i) => i ? x.lineTo(...p) : x.moveTo(...p)); x.closePath(); x.fill(); };
    for (let k = 0; k < nv; k++) {
      const an = dir * (0.72 + 0.35 * r()), sd = 11.3 * k + r() * 5, yc = (k + 0.32 + 0.36 * r()) / nv * h, P = path(-0.12 * w, yc - Math.tan(an) * 0.62 * w, an, 1.24 * w / Math.cos(an) + 0.2 * w, sd, 0.5), main = k === (nv >> 1) ? 1 : 0.62, side = r() < 0.5 ? 1 : -1;
      for (let q = 1; q <= 7; q++) ribbon(P, (0.03 + 0.055 * q) * w, 0.034 * main, false, sd + 3, side * 0.03 * w); ribbon(P, 0.026 * w, 0.34 * main, false, sd); ribbon(P, 0.012 * w, 0.62 * main, false, sd + 1);
      for (let q = 0, m = 1 + (r() < 0.45 ? 1 : 0); q < m; q++) { const i = Math.floor(P.length * (0.22 + 0.45 * r())), c = path(P[i][0], P[i][1], an + (r() < 0.5 ? 1 : -1) * (0.32 + 0.28 * r()), (0.45 + 0.35 * r()) * w, sd + 20 + q, 0.35); for (let z = 1; z < 4; z++) ribbon(c, 0.045 * z * w, 0.03 * main, true, sd + 5); ribbon(c, 0.012 * w, 0.42 * main, true, sd + 4); }
    }
    return over(x, linHex(s.color), 1);
  },
  snow(s, g) {
    const { w, h, r } = g, x = cvs(w, h), F = (cx, cy, R, a0) => { x.save(); x.translate(cx, cy); x.rotate(a0); x.lineWidth = Math.max(2.2, R * 0.085); for (let k = 0; k < 6; k++) { x.rotate(TAU / 6); x.beginPath(); x.moveTo(0, 0); x.lineTo(0, -R); for (const [t, l] of [[0.42, 0.26], [0.66, 0.22], [0.86, 0.13]]) { x.moveTo(-l * R * 0.8, -(t + l * 0.62) * R); x.lineTo(0, -t * R); x.lineTo(l * R * 0.8, -(t + l * 0.62) * R); } x.stroke(); } x.restore(); };
    x.strokeStyle = x.fillStyle = s.tip; const L = (s.pat ?? g.finger) % 2 ? [[0.52, 0.55, 0.37], [0.16, 0.2, 0.14], [0.86, 0.86, 0.13]] : [[0.32, 0.34, 0.24], [0.7, 0.7, 0.28]]; for (const [u, v, q] of L) F(u * w, v * h, q * w, r()); for (let i = 0; i < 9; i++) { x.beginPath(); x.arc(r() * w, r() * h, w * (0.008 + 0.012 * r()), 0, TAU); x.fill(); } return over(x, linHex(s.color), s.op ?? 1);
  },
  // Светр: рельєф гелем (коса посередині, дрібні петлі з боків)
  knit(s, g) {
    const { w, h } = g, bump = new Float32Array(w * h), la = 0.46 * w, A = 0.085 * w, wd = 0.092 * w;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const X = i - w / 2, ph = j / la * TAU; let z = 0; for (let k = 0; k < 3; k++) { const p = ph + k * TAU / 3, xc = Math.sin(p) * A * 1.35, over1 = 0.5 + 0.5 * Math.cos(p), t = (X - xc) / wd; if (Math.abs(t) < 1) z = Math.max(z, Math.sqrt(1 - t * t) * (0.62 + 0.38 * over1)); }
      const ax = Math.abs(X); if (ax > 0.245 * w) { const cw = 0.105 * w, q = (ax - 0.25 * w) / cw, f = q - Math.floor(q), yy = (j + (f < 0.5 ? f : 1 - f) * cw * 0.9) / (cw * 0.62), e = yy - Math.floor(yy); z = Math.max(z, 0.55 * Math.sin(Math.PI * f) ** 0.6 * Math.sin(Math.PI * e) ** 0.7); }
      bump[j * w + i] = z * 0.42;
    }
    const n = w * h, c = linHex(s.color), rgb = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const o = 0.80 + 0.20 * sst(0.0, 0.22, bump[i]); rgb[i * 3] = c[0] * o; rgb[i * 3 + 1] = c[1] * o; rgb[i * 3 + 2] = c[2] * o; } return { rgb, bump, rough: 0.85 };
  },
  floral(s, g) {
    const { w, h, r } = g, x = cvs(w, h), m = g.finger % 2 ? 1 : -1, X = u => (0.5 + (u - 0.5) * m) * w, B = [[0.2, 1.02], [0.3, 0.72], [0.62, 0.5], [0.56, 0.12]], at = t => { const a = (1 - t) ** 3, b = 3 * t * (1 - t) ** 2, c = 3 * t * t * (1 - t), d = t ** 3; return [X(a * B[0][0] + b * B[1][0] + c * B[2][0] + d * B[3][0]), (a * B[0][1] + b * B[1][1] + c * B[2][1] + d * B[3][1]) * h]; };
    x.strokeStyle = s.leaf; x.lineWidth = 0.014 * w; x.beginPath(); for (let t = 0; t <= 1.001; t += 0.04) x.lineTo(...at(t)); x.stroke();
    x.fillStyle = s.leaf; for (let k = 0; k < 9; k++) { const t = 0.12 + k * 0.1, p = at(t), q = at(t + 0.03), an = Math.atan2(q[1] - p[1], q[0] - p[0]) + (k % 2 ? 1 : -1) * (0.75 + 0.2 * r()), l = w * (0.15 + 0.04 * r()) * (1 - 0.4 * t); x.save(); x.translate(...p); x.rotate(an); x.globalAlpha = 0.9; x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(l * 0.5, -l * 0.33, l, 0); x.quadraticCurveTo(l * 0.5, l * 0.33, 0, 0); x.fill(); x.restore(); }
    const fl = (cx, cy, R) => { const a0 = r() * TAU; for (let k = 0; k < 5; k++) { x.save(); x.translate(cx, cy); x.rotate(a0 + k * TAU / 5); const gr = x.createLinearGradient(0, 0, R, 0); gr.addColorStop(0, s.petal2); gr.addColorStop(0.55, s.petal); gr.addColorStop(1, s.petal); x.fillStyle = gr; x.beginPath(); x.moveTo(0, 0); x.bezierCurveTo(R * 0.25, -R * 0.62, R * 0.95, -R * 0.55, R, -R * 0.08); x.quadraticCurveTo(R * 0.9, 0, R, R * 0.08); x.bezierCurveTo(R * 0.95, R * 0.55, R * 0.25, R * 0.62, 0, 0); x.fill(); x.globalAlpha = 0.25; x.strokeStyle = s.petal2; x.lineWidth = 1.1; x.stroke(); x.restore(); } x.fillStyle = s.core; for (let k = 0; k < 7; k++) { x.beginPath(); x.arc(cx + Math.cos(k * 0.9) * R * 0.13 * (k ? 1 : 0), cy + Math.sin(k * 0.9) * R * 0.13 * (k ? 1 : 0), R * 0.075, 0, TAU); x.fill(); } };
    const a = at(0.34), b = at(0.68); fl(a[0] + 0.05 * w * m, a[1], 0.225 * w); fl(b[0] - 0.02 * w * m, b[1], 0.165 * w); const e = at(0.97); x.fillStyle = s.petal; x.beginPath(); x.arc(e[0], e[1], 0.035 * w, 0, TAU); x.fill();
    return over(x, linHex(s.color), s.op ?? 0.84);
  },
  plaid(s, g) {
    const { w, h, r } = g, x = cvs(w, h), o = (r() - 0.5) * 0.12, P = 0.62 * w; x.translate(w / 2, h / 2); x.rotate((s.tilt ?? 0) + (r() - 0.5) * 0.05); const D = 2 * h;
    const band = (c, a, p, q) => { x.globalAlpha = a; x.fillStyle = c; for (let k = -4; k < 5; k++) { x.fillRect((k + p + o) * P, -D, q * P, 2 * D); x.fillRect(-D, (k + p - o) * P, 2 * D, q * P); } };
    band(s.dark, 0.5, 0.06, 0.36); band(s.mid, 0.5, 0.52, 0.17); band(s.line, 0.85, 0.215, 0.04); band(s.line2 || '#ffffff', 0.8, 0.78, 0.03); return over(x, linHex(s.color), 1);
  },
  // Стрази: огранка, власні спалахи, тінь на лаку
  stones(s, g) {
    const { w, h, r, seed } = g, base = s.under ? drawArt(s.under, g.src || { ar: h / w, uv: g.poly.map(([a, b]) => [a / w, b / h]), seed, finger: g.finger, w: g.px, Km: g.Km }) : { rgb: linHex(s.color), op: s.op ?? 1 };
    const rgb = base.rgb.length === 3 ? plane(w, h, base.rgb) : base.rgb, op = typeof base.op === 'number' ? new Float32Array(w * h).fill(base.op) : base.op, spark = base.spark || new Float32Array(w * h), rough = new Float32Array(w * h).fill(s.finish === 'matte' ? 1 : 0), L = [];
    const cut = U => { let v = 1e9; for (const [a, b] of g.poly) if (b < h * 0.5 && Math.abs(a / w * 2 - 1 - U) < 0.09) v = Math.min(v, b); return v > 1e8 ? 0.1 * h : v; };
    if (s.set === 'line') for (let k = 0; k < 7; k++) L.push([0.5 * w + (k % 2 ? 1 : -1) * 0, (0.16 + k * 0.105 * w / h * 1.15) * h, (0.075 - k * 0.006) * w]);
    else { for (let k = -2; k <= 2; k++) { const U = k * 0.31; L.push([(U + 1) / 2 * w, cut(U) + 0.115 * w, (k & 1 ? 0.056 : 0.07) * w]); } L.push([0.5 * w, cut(0) + 0.33 * w, 0.115 * w], [0.325 * w, cut(0) + 0.275 * w, 0.045 * w], [0.675 * w, cut(0) + 0.275 * w, 0.045 * w], [0.5 * w, cut(0) + 0.515 * w, 0.05 * w]); }
    for (const [cx, cy, R] of L) { const id = Math.round(cx * 7 + cy * 13) + seed, a0 = hash(id, 1, 5) * TAU, x0 = Math.max(0, Math.floor(cx - R * 1.7)), x1 = Math.min(w, Math.ceil(cx + R * 1.7)), y0 = Math.max(0, Math.floor(cy - R * 1.7)), y1 = Math.min(h, Math.ceil(cy + R * 1.7));
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const X = (i + 0.5 - cx) / R, Y = (j + 0.5 - cy) / R, d = Math.hypot(X, Y), k = j * w + i; if (d > 1) { const t = bell((d - 1) / 0.28) * 0.5; for (let c = 0; c < 3; c++) rgb[k * 3 + c] *= 1 - t; continue; }
        const a = (Math.atan2(Y, X) + a0 + TAU * 2) % TAU / TAU * 8, f = Math.floor(a), oct = d * Math.cos((a - f - 0.5) * TAU / 8), tab = oct < 0.5, kite = Math.floor(a * 2), z = tab ? hash(id, 99, 3) * 0.25 + 0.35 + 0.35 * (X * 0.5 - Y * 0.5) : [0.06, 0.16, 0.42, 0.85, 0.3, 1][hash(id, kite, 7) * 6 | 0], ed = d > 0.9 ? 0.45 : 1, hu = hash(id, kite, 9), fire = !tab && hu < 0.22;
        for (let c = 0; c < 3; c++) rgb[k * 3 + c] = z * ed * (fire ? [[1.1, 0.75, 0.7], [0.75, 0.95, 1.15], [1.05, 1.0, 0.7]][hu * 13 | 0]?.[c] ?? 1 : [0.96, 0.98, 1][c]); op[k] = 1; rough[k] = 1; spark[k] = !tab && hash(id, kite, 21) < 0.16 ? 1.8 : tab && Math.hypot(X + 0.18, Y + 0.2) < 0.13 ? 2.2 : 0; }
    }
    return { rgb, op, spark, roughMap: rough, rough: 0 };
  },
};
function liner(g, P, col, o) { const x = cvs(g.w, g.h); x.strokeStyle = col; x.lineWidth = 0.02 * g.w; x.beginPath(); P.forEach(p => x.lineTo(...p)); x.stroke(); const D = grab(x); for (let i = 0; i < o.op.length; i++) { const a = D[i * 4 + 3] / 255; if (a) { o.op[i] = o.op[i] * (1 - a) + a; for (let k = 0; k < 3; k++) o.rgb[i * 3 + k] = o.rgb[i * 3 + k] * (1 - a) + cap(lin1(D[i * 4 + k])) * a; } } return o; }
