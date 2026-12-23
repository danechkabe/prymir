// Фотореалістичне малювання манікюру на ФОТО: типізовані масиви, лінійне світло, без WebGL.
// Лак = колір × розсіяне світло самої руки + справжній відблиск з бібліотеки docs/light (зняті з реальних нігтів).
// paintPhoto(imageData, nails, manicure, params) -> новий ImageData
//   nails: [{ poly:[[x,y]…] у пікселях фото, ux?, uy? (кутикула→кінчик), finger? (0 великий … 4 мізинець) }]
//   params: { edge, gloss, shadow } 0..1 (товщина краю, блиск, об'єм), seed, light (id руки з бібліотеки), mirror
import { drawArt, linHex } from './art.js';

export const DEFAULTS = { edge: 0.5, gloss: 0.45, shadow: 0.75, seed: 1 };   // найближчі до справжнього лаку (12 фото, порівняння розподілів яскравості)
export const LIN = Float32Array.from({ length: 256 }, (_, v) => v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const enc = x => x <= 0.0031308 ? x * 3294.6 : 255 * (1.055 * Math.pow(x, 1 / 2.4) - 0.055);
const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const sst = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const med = a => { if (!a.length) return 0; const s = Float64Array.from(a).sort(); return s[s.length >> 1]; };
const pct = (a, q) => { if (!a.length) return 0; const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(s.length * q))]; };
const rng = seed => { let s = (seed * 2654435761 + 1013904223) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };

// ---------- бібліотека світла ----------

let LIGHT = null;
const LW = 24, LH = 36;                                       // груба сітка для порівняння відблисків
export async function loadLight(base = new URL('./light/', import.meta.url).href) {
  if (LIGHT) return LIGHT;
  const J = await (await fetch(base + 'light.json')).json(), im = await createImageBitmap(await (await fetch(base + 'atlas.webp')).blob());
  const c = new OffscreenCanvas(im.width, im.height), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
  const D = x.getImageData(0, 0, im.width, im.height).data, { tw, th, cols } = J;
  for (const h of J.hands) {
    h.E = exposure(h.skin, null, h.p97).E;
    for (const n of h.nails) {
      const X = n.t % cols * tw, Y = (n.t / cols | 0) * th, k = n.k = new Float32Array(tw * th);
      for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) { const r = D[((Y + j) * im.width + X + i) * 4] / 255, v = r * r; k[j * tw + i] = v; }
    }
    // пелена (розсіяне світло на лаку) уже є в кольорі, тому п'єдестал знімаємо; слабкі руки підтягуємо до звичайного блиску (98% ≈ 0.45 яскравості білого)
    h.pk = med(h.nails.map(n => pct(n.k, 0.98))); h.cr = med(h.nails.map(n => { const g = []; for (let j = 2; j < th - 2; j += 3) for (let i = 2; i < tw - 2; i += 3) { const p = j * tw + i; g.push(Math.hypot(n.k[p + 1] - n.k[p - 1], n.k[p + tw] - n.k[p - tw]) / 2); } return pct(g, 0.98) / (pct(n.k, 0.98) + 0.02) * 10; })); const f = Math.pow(clamp(0.55 / (h.pk + 0.02), 0.65, 3), 0.55) / Math.pow(h.E, 0.45);
    for (const n of h.nails) { const b = pct(n.k, 0.3) * 0.85, k = n.k, t98 = Math.max(0.03, pct(n.k, 0.985) - b); for (let i = 0; i < k.length; i++) { const v = Math.max(0, k[i] - b); const x = v / t98, y = x < 1 ? crisp(x, h.cr) : x; k[i] = y * t98 * f * (1 + 1.4 * sst(0.55, 0.92, y * t98 + b)); } n.t = (0.14 * h.pk + 0.012) * f; n.lo = small(k, tw, th); n.cen = centroid(n.lo); }
  }
  return LIGHT = J;
}
// різкіший край відблиску: що розмитіший він у бібліотеці, то сильніше
function crisp(x, c) { const s = x * x * (3 - 2 * x), a = 1 - sst(1.0, 1.5, c); return x + (0.6 + 0.3 * a) * (s - x) + 0.75 * a * (s * s * (3 - 2 * s) - s); }
function small(k, tw, th) {                                    // LW×LH, розмито, без середнього, норма 1
  const o = new Float32Array(LW * LH), sx = tw / LW, sy = th / LH;
  for (let j = 0; j < LH; j++) for (let i = 0; i < LW; i++) { let s = 0, n = 0; for (let y = j * sy | 0; y < (j + 1) * sy; y++) for (let x = i * sx | 0; x < (i + 1) * sx; x++) { s += Math.min(k[y * tw + x], 1.2); n++; } o[j * LW + i] = s / n; }
  return blurN(o, LW, LH, 1.6);
}
function centroid(m) { let s = 1e-6, x = 0, y = 0; const b = pct(m, 0.5); for (let j = 0; j < LH; j++) for (let i = 0; i < LW; i++) { const v = Math.max(0, m[j * LW + i] - b); s += v; x += v * ((i + 0.5) / LW * 2 - 1); y += v * ((j + 0.5) / LH * 2 - 1); } return [x / s, y / s]; }
function unit(m) { let a = 0; for (const v of m) a += v; a /= m.length; let s = 0; const o = Float32Array.from(m, v => { const d = v - a; s += d * d; return d; }); s = Math.sqrt(s) || 1; for (let i = 0; i < o.length; i++) o[i] /= s; return o; }

function kernel(s) { const r = Math.max(1, Math.ceil(s * 2.6)), k = []; let t = 0; for (let i = -r; i <= r; i++) { const v = Math.exp(-i * i / (2 * s * s)); k.push(v); t += v; } return [k.map(v => v / t), r]; }
function blurN(a, w, h, s, m) {                                // гаус; з маскою m — нормалізований
  if (s < 0.15) return a;
  const [k, r] = kernel(s), t = new Float32Array(w * h), tm = m && new Float32Array(w * h), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0, q = 0; for (let i = -r; i <= r; i++) { const p = y * w + clamp(x + i, 0, w - 1), z = m ? k[i + r] * m[p] : k[i + r]; v += a[p] * z; q += z; } t[y * w + x] = m ? v : v / q; if (m) tm[y * w + x] = q; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0, q = 0; for (let i = -r; i <= r; i++) { const p = clamp(y + i, 0, h - 1) * w + x; v += t[p] * k[i + r]; q += (m ? tm[p] : 1) * k[i + r]; } o[y * w + x] = q > 1e-5 ? v / q : a[y * w + x]; }
  return o;
}

// ---------- геометрія нігтя ----------

const NP = 160;
const inPoly = (P, x, y) => { let s = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if (P[i][1] > y !== P[j][1] > y && x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) s = !s; return s; };
function resample(P, N) { const n = P.length, L = [0]; for (let i = 0; i < n; i++) { const q = P[(i + 1) % n]; L.push(L[i] + Math.hypot(P[i][0] - q[0], P[i][1] - q[1])); } const T = L[n], R = []; let j = 0; for (let i = 0; i < N; i++) { const t = i / N * T; while (L[j + 1] < t) j++; const a = P[j], b = P[(j + 1) % n], f = (t - L[j]) / (L[j + 1] - L[j] || 1); R.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]); } return R; }
const smooth = (R, s) => { const n = R.length, [k, r] = kernel(Math.max(0.6, s)); return R.map((_, i) => { let x = 0, y = 0; for (let d = -r; d <= r; d++) { const q = R[(i + d + n * 4) % n]; x += q[0] * k[d + r]; y += q[1] * k[d + r]; } return [x, y]; }); };
const area = P => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
function hull(P) { const p = [...P].sort((a, b) => a[0] - b[0] || a[1] - b[1]), c = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), h = []; for (const s of [p, [...p].reverse()]) { const l = []; for (const q of s) { while (l.length > 1 && c(l[l.length - 2], l[l.length - 1], q) <= 0) l.pop(); l.push(q); } l.pop(); h.push(...l); } return h; }
// Контур маски -> чистий обрис нігтя: рідкі точки сплайном, шпичаки й зазубрини зрізано (розмикання колом), вм'ятини закрито (ніготь опуклий), згладжено
export function contour(poly) {
  let P = poly.filter((p, i) => { const q = poly[(i + 1) % poly.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3; }); const n0 = P.length;
  if (n0 < 40) { const R = []; for (let i = 0; i < n0; i++) { const a = P[(i + n0 - 1) % n0], b = P[i], c = P[(i + 1) % n0], d = P[(i + 2) % n0]; for (let k = 0; k < 8; k++) { const t = k / 8, u = t * t, v = u * t; R.push([0, 1].map(z => 0.5 * (2 * b[z] + (c[z] - a[z]) * t + (2 * a[z] - 5 * b[z] + 4 * c[z] - d[z]) * u + (3 * b[z] - a[z] - 3 * c[z] + d[z]) * v))); } } P = R; }
  P = smooth(resample(P, NP), 1.2); const A0 = Math.abs(area(P)), w = Math.sqrt(A0 / 1.35), ce = w / 40, r0 = 0.11 * w; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const gw = Math.ceil((x1 - x0) / ce) + 1, gh = Math.ceil((y1 - y0) / ce) + 1, B = []; let mx = 0, my = 0, mt = 0;
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const x = x0 + i * ce, y = y0 + j * ce; if (!inPoly(P, x, y)) continue; let d = 1e12; for (let k = 0; k < NP; k++) { const a = P[k], b = P[(k + 1) % NP], ex = b[0] - a[0], ey = b[1] - a[1], t = clamp(((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey + 1e-9)), q = (x - a[0] - ex * t) ** 2 + (y - a[1] - ey * t) ** 2; if (q < d) d = q; } d = Math.sqrt(d); if (d >= r0) { B.push(x, y, d); const m = d; mx += x * m; my += y * m; mt += m; } }
  if (B.length > 30) {                                         // розімкнута фігура = об'єднання вписаних кіл; обрис по променях від центра
    mx /= mt; my /= mt; const R = []; for (let k = 0; k < NP; k++) { const a = k / NP * 2 * Math.PI, dx = Math.cos(a), dy = Math.sin(a); let best = 0; for (let i = 0; i < B.length; i += 3) { const ox = B[i] - mx, oy = B[i + 1] - my, pr = ox * dx + oy * dy, o2 = ox * ox + oy * oy - pr * pr, r2 = B[i + 2] * B[i + 2]; if (o2 < r2) { const e = pr + Math.sqrt(r2 - o2); if (e > best) best = e; } } R.push([mx + dx * best, my + dy * best]); }
    const H = hull(R); P = resample(Math.abs(area(R)) > 0.88 * Math.abs(area(H)) ? H : R, NP);
  }
  return smooth(P, 0.05 * NP / 5);
}
function moments(P) {
  let A = 0, cx = 0, cy = 0; const n = P.length;
  for (let i = 0; i < n; i++) { const [x0, y0] = P[i], [x1, y1] = P[(i + 1) % n], c = x0 * y1 - x1 * y0; A += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c; }
  A /= 2; cx /= 6 * A; cy /= 6 * A; let xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < n; i++) { const x0 = P[i][0] - cx, y0 = P[i][1] - cy, x1 = P[(i + 1) % n][0] - cx, y1 = P[(i + 1) % n][1] - cy, c = x0 * y1 - x1 * y0; xx += (x0 * x0 + x0 * x1 + x1 * x1) * c; yy += (y0 * y0 + y0 * y1 + y1 * y1) * c; xy += (x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * c; }
  xx /= 12 * A; yy /= 12 * A; xy /= 24 * A; const an = 0.5 * Math.atan2(2 * xy, xx - yy), d = Math.hypot(xx - yy, 2 * xy), e = Math.sqrt((xx + yy + d) / Math.max(1e-6, xx + yy - d));
  return { A: Math.abs(A), cx, cy, ux: Math.cos(an), uy: Math.sin(an), e };
}
function lineFit(T, X) { let n = 0, a = 0, b = 0, c = 0, d = 0; T.forEach((t, i) => { if (!isFinite(X[i])) return; n++; a += t; b += t * t; c += X[i]; d += t * X[i]; }); const q = n * b - a * a; return n < 2 || !q ? [c / (n || 1), 0] : [(c * b - a * d) / q, (n * d - a * c) / q]; }

function frame(n) {                                            // u,v нігтя: v 0 кутикула → 1 край, u 0..1 зліва направо (кінчик угору); бокові «рейки» за серединою
  const P = n.P, { cx, cy, ux, uy } = n, vx = -uy, vy = ux; let lo = 1e9, hi = -1e9;
  const Q = P.map(([x, y]) => { const a = (x - cx) * ux + (y - cy) * uy, b = (x - cx) * vx + (y - cy) * vy; lo = Math.min(lo, a); hi = Math.max(hi, a); return [a, b]; });
  const L = hi - lo, T = [], l = [], r = [];
  for (let i = 0; i < 11; i++) { const t = 0.22 + 0.05 * i, y = lo + t * L; let a = Infinity, b = -Infinity; for (let j = 0; j < NP; j++) { const p = Q[j], q = Q[(j + 1) % NP]; if ((p[0] - y) * (q[0] - y) < 0) { const x = p[1] + (y - p[0]) / (q[0] - p[0]) * (q[1] - p[1]); a = Math.min(a, x); b = Math.max(b, x); } } T.push(t); l.push(a); r.push(b); }
  let pl = lineFit(T, l), pr = lineFit(T, r); const w = pr[0] + pr[1] * 0.5 - pl[0] - pl[1] * 0.5, m = 0.22 * w;
  const lim = p => { const s = clamp(p[1], -m, m); return [p[0] + (p[1] - s) * 0.47, s]; }; pl = lim(pl); pr = lim(pr);
  Object.assign(n, { vx, vy, lo, L, pl, pr, w, ar: L / w });
  n.uvPoly = Q.map(([a, b]) => { const v = (a - lo) / L, x0 = pl[0] + pl[1] * v, x1 = pr[0] + pr[1] * v; return [(b - x0) / (x1 - x0), v]; });
}
const uv = (n, x, y, o) => { const dx = x - n.cx, dy = y - n.cy, v = (dx * n.ux + dy * n.uy - n.lo) / n.L, b = dx * n.vx + dy * n.vy, x0 = n.pl[0] + n.pl[1] * v, x1 = n.pr[0] + n.pr[1] * v; o[0] = (b - x0) / (x1 - x0); o[1] = v; };

function field(n, W, H) {                                      // відстань зі знаком до контуру (px, + всередині) у вікні нігтя
  const P = n.P, m = Math.ceil(n.w * 0.42) + 3; let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  x0 = Math.max(0, Math.floor(x0 - m)); y0 = Math.max(0, Math.floor(y0 - m)); x1 = Math.min(W, Math.ceil(x1 + m)); y1 = Math.min(H, Math.ceil(y1 + m));
  const w = x1 - x0, h = y1 - y0, D = new Float32Array(Math.max(0, w * h)), ax = new Float32Array(NP), ay = ax.slice(), bx = ax.slice(), by = ax.slice(), il = ax.slice();
  for (let i = 0; i < NP; i++) { const a = P[i], b = P[(i + 1) % NP]; ax[i] = a[0]; ay[i] = a[1]; bx[i] = b[0] - a[0]; by[i] = b[1] - a[1]; il[i] = 1 / (bx[i] * bx[i] + by[i] * by[i] + 1e-12); }
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const px = x0 + i + 0.5, py = y0 + j + 0.5; let d = 1e12, s = false;
    for (let k = 0; k < NP; k++) { const dx = px - ax[k], dy = py - ay[k]; let t = (dx * bx[k] + dy * by[k]) * il[k]; t = t < 0 ? 0 : t > 1 ? 1 : t; const ex = dx - bx[k] * t, ey = dy - by[k] * t, q = ex * ex + ey * ey; if (q < d) d = q; const c1 = ay[k] > py, c2 = ay[k] + by[k] > py; if (c1 !== c2 && px < bx[k] * (py - ay[k]) / by[k] + ax[k]) s = !s; }
    D[j * w + i] = s ? Math.sqrt(d) : -Math.sqrt(d);
  }
  Object.assign(n, { x0, y0, rw: w, rh: h, D });
}

const inPoly2 = (N, x, y) => N.some(n => Math.abs(x - n.cx) < n.R * 2.5 && Math.abs(y - n.cy) < n.R * 2.5 && inPoly(n.P, x, y));
// Напрям кутикула→кінчик, якщо його не дали. Палець = куди від нігтя найдалі тягнеться шкіра; далі вісь контуру, звуження краю, сусідні пальці.
function orient(N, src, W, H) {
  const col = (x, y) => { x = clamp(Math.floor(x), 0, W - 1); y = clamp(Math.floor(y), 0, H - 1); const p = (y * W + x) * 4; return [LIN[src[p]], LIN[src[p + 1]], LIN[src[p + 2]]]; };
  const chr = c => { const s = c[0] + c[1] + c[2] + 1e-4; return [c[0] / s, c[1] / s, c[2] / s]; }, inside = (x, y) => inPoly2(N, x, y);
  for (const n of N) n.R = Math.sqrt(n.A / Math.PI);
  const sides = []; for (const n of N) { const wd = Math.sqrt(n.A / n.e) * 0.56, k = n.e > 1.25 ? 2 : 1; for (const s of [-1, 1]) for (const t of [-0.3, -0.1, 0.1, 0.3]) { const x = n.cx + n.ux * t * 2 * n.R - n.uy * s * (wd + n.R * 0.22), y = n.cy + n.uy * t * 2 * n.R + n.ux * s * (wd + n.R * 0.22); if (x > 0 && y > 0 && x < W && y < H && !inPoly2(N, x, y)) { const c = col(x, y); if (c[0] > c[1] * 1.03 && c[0] > c[2] * 1.05) for (let i = 0; i < k; i++) sides.push(c); } } }
  const strict = sides.filter(c => c[0] > c[1] * 1.2 && c[0] > c[2] * 1.4); if (strict.length > sides.length * 0.25) sides.splice(0, sides.length, ...strict);
  const all = sides.length > 6 ? [0, 1, 2].map(k => med(sides.map(c => c[k]))) : null, ca = all && chr(all), ya = all && Math.log(lum(...all) + 0.01);
  for (const n of N) {
    if (n.given) { n.vote = 3; continue; }
    // шкіра одразу біля контуру: найтепліша половина точок
    const S = []; for (let i = 0; i < NP; i += 4) { const [x, y] = n.P[i], dx = x - n.cx, dy = y - n.cy, l = Math.hypot(dx, dy) || 1, X = x + dx / l * n.R * 0.22, Y = y + dy / l * n.R * 0.22; if (X > 0 && Y > 0 && X < W && Y < H && !inside(X, Y)) { const c = col(X, Y); if (c[0] > c[1] * 1.03 && c[0] > c[2] * 1.05 && (!all || (h => Math.abs(h[0] - ca[0]) + Math.abs(h[1] - ca[1]) + Math.abs(h[2] - ca[2]) < 0.2 && Math.abs(Math.log(lum(...c) + 0.01) - ya) < 1.1)(chr(c)))) S.push(c); } }
    const sk = S.length > 5 ? [0, 1, 2].map(k => med(S.map(c => c[k]))) : all || [0.5, 0.33, 0.26], cs = chr(sk), ys = Math.log(lum(...sk) + 0.01), like = c => { const h = chr(c); return Math.abs(h[0] - cs[0]) + Math.abs(h[1] - cs[1]) + Math.abs(h[2] - cs[2]) < 0.13 && Math.abs(Math.log(lum(...c) + 0.01) - ys) < 0.7; };
    let fx = 0, fy = 0, tot = 0; for (let k = 0; k < 36; k++) {
      const a = k / 36 * 2 * Math.PI, dx = Math.cos(a), dy = Math.sin(a); let e = 0; for (const [x, y] of n.P) { const X = x - n.cx, Y = y - n.cy, d = X * dx + Y * dy; if (d > e && Math.abs(X * dy - Y * dx) < n.R * 0.25) e = d; }
      let run = 0, miss = 0; for (let t = 0.18; t < 6; t += t < 2 ? 0.12 : 0.2) { const x = n.cx + dx * (e + t * n.R), y = n.cy + dy * (e + t * n.R); if (x < 0 || y < 0 || x >= W || y >= H) { run += (6 - t) * 0.45; break; } if (!inside(x, y) && like(col(x, y))) { run = t; miss = 0; } else if (++miss > 2) break; }
      const r = run / 6, q = r * r * r; fx += dx * q; fy += dy * q; tot += q;
    }
    const fl = Math.hypot(fx, fy), st = tot > 0.12 ? fl / tot : 0, tx = -fx / (fl || 1), ty = -fy / (fl || 1), d = tx * n.ux + ty * n.uy;                 // кінчик — навпроти пальця
    const q = n.P.map(([x, y]) => [(x - n.cx) * n.ux + (y - n.cy) * n.uy, (y - n.cy) * n.ux - (x - n.cx) * n.uy]), lo = Math.min(...q.map(a => a[0])), hi = Math.max(...q.map(a => a[0])), L = hi - lo, wa = (a, b) => { const x = q.filter(p => p[0] >= lo + a * L && p[0] <= lo + b * L).map(p => p[1]); return x.length > 3 ? Math.max(...x) - Math.min(...x) : 1; };
    const taper = clamp((wa(0, 0.3) - wa(0.7, 1)) / Math.max(wa(0.3, 0.7), 1) * 1.5, -0.6, 0.6); n.st = st;
    if (st > 0.5 && (Math.abs(d) < 0.72 && n.e < 1.45 || Math.abs(d) < 0.35 && n.e < 1.8 || n.e < 1.12)) { n.ux = tx; n.uy = ty; n.vote = 0.4 + st * 2; }                                              // вкорочений ракурсом ніготь: вісь контуру лежить упоперек пальця
    else { n.vote = d * st * 3.2 + taper; if (n.vote < 0) { n.ux = -n.ux; n.uy = -n.uy; n.vote = -n.vote; } const e = tx * n.ux + ty * n.uy; if (e > 0.6) { const wm = 0.15 + 0.85 * clamp((n.e - 1.12) / 0.5), wt = clamp(st * 1.4) * (1 - 0.8 * wm), X = n.ux * wm + tx * wt, Y = n.uy * wm + ty * wt, h = Math.hypot(X, Y); n.ux = X / h; n.uy = Y / h; } }
  }
  const U0 = N.map(n => [n.ux, n.uy, n.given ? 1 : clamp((n.e - 1.12) / 0.4)]);
  N.forEach((n, i) => { if (n.given || U0[i][2] > 0.85) return; let x = n.ux * (0.25 + U0[i][2]), y = n.uy * (0.25 + U0[i][2]); N.forEach((m, j) => { if (j === i || U0[j][0] * n.ux + U0[j][1] * n.uy < 0.5) return; const d2 = ((m.cx - n.cx) ** 2 + (m.cy - n.cy) ** 2) / n.A, w = (0.1 + U0[j][2]) * Math.exp(-d2 / 14); x += U0[j][0] * w; y += U0[j][1] * w; }); const h = Math.hypot(x, y); n.ux = x / h; n.uy = y / h; });
  for (let it = 0; it < 3; it++) for (const n of N) { if (n.vote >= 0.9) continue; let x = 0, y = 0; for (const m of N) { if (m === n) continue; const d = Math.hypot(m.cx - n.cx, m.cy - n.cy) / Math.sqrt(n.A), w = (0.2 + m.vote) * Math.exp(-d * d / 18); x += m.ux * w; y += m.uy * w; } if (n.ux * x + n.uy * y < 0) { n.ux = -n.ux; n.uy = -n.uy; } }
}

// Руки на фото (буває дві) і пальці
function hands(N) {
  const id = N.map((_, i) => i), root = i => { while (id[i] !== i) i = id[i]; return i; };
  for (let i = 0; i < N.length; i++) for (let j = 0; j < i; j++) { const a = N[i], b = N[j], w = Math.sqrt((a.A + b.A) / 2), d = Math.hypot(a.cx - b.cx, a.cy - b.cy) / w, t = Math.acos(clamp(a.ux * b.ux + a.uy * b.uy, -1, 1)) * 57.3; if (d / 5.5 + t / 95 < 1) id[root(i)] = root(j); }
  const G = new Map(); N.forEach((n, i) => { const r = root(i); if (!G.has(r)) G.set(r, []); G.get(r).push(n); });
  let h = 0;
  for (const g of G.values()) {
    let x = 0, y = 0; for (const n of g) { x += n.ux; y += n.uy; } const l = Math.hypot(x, y) || 1, ax = -y / l, ay = x / l;
    g.forEach(n => { n.t = n.cx * ax + n.cy * ay; n.hand = h; n.mean = Math.atan2(y, x); }); g.sort((a, b) => a.t - b.t); g.forEach((n, i) => { n.pos = g.length > 1 ? i / (g.length - 1) : 0.5; n.ord = i; n.of = g.length; });
    if (g.every(n => n.finger == null)) {
      const k = g.length, big = n => n.w * n.w * 1; let f;
      if (k >= 5) { const th = big(g[0]) > big(g[k - 1]); f = g.map((_, i) => Math.min(4, th ? i : k - 1 - i)); } else if (k > 1) { const s = big(g[0]) >= big(g[k - 1]) ? 1 : -1, o = k === 4 ? 1 : k === 3 ? 1 : 2; f = g.map((_, i) => s > 0 ? o + i : o + k - 1 - i); } else f = [3];
      g.forEach((n, i) => { n.finger = f[i]; });
    } else g.forEach((n, i) => { if (n.finger == null) n.finger = 1 + i % 4; });
    h++;
  }
  return G.size;
}

// ---------- світло на фото ----------

function skinRho(s) { const rb = s[0] / Math.max(1e-4, s[2]); return Math.exp(Math.log(0.40) + (Math.log(0.13) - Math.log(0.40)) * sst(2.3, 5.2, rb)); }
// E: яскравість білого матового аркуша на місці руки (1 = біле). Залежність від яскравості шкіри знята з 1342 фото зі світлим лаком
export function exposure(skin, bare, p97, L = [1, 1, 1], white = null) {
  const Ys = Math.max(1e-3, lum(...skin)), rho = skinRho(skin.map((v, i) => v / L[i])); let t = 10 * (0.40 + 0.64 * Math.log(Ys)) + 5 * Math.log(Ys / rho) + 5 * Math.log(clamp((p97 || 0.8) / 0.9, 0.2, 1.1)), w = 20;
  if (bare) { t += 11 * Math.log(bare / 0.42); w += 11; } if (white) { t += 9 * white.w * Math.log(white.Y / 0.82); w += 9 * white.w; } return { E: clamp(Math.exp(t / w), 0.1, 1.3), rho };
}
// Колір світла (r, g, b; яскравість 1): наскільки шкіра виходить за межі можливого для шкіри, далі уточнюють яскраві майже нейтральні пікселі фото
export function lightColor(skin, src, W, H, y88, kb = 1) {
  const k = [Math.log(skin[0] / skin[1]), Math.log(skin[2] / skin[1])], mu = [0.51, -0.20], lo = [0.28, -0.65], hi = [0.83, -0.05];
  const s = k.map((v, i) => { const c = clamp(v, lo[i], hi[i]); return clamp((v - c) * 0.9 + 0.35 * (c - mu[i]), -0.9, 0.9); }), A = [], yl = (s[1] * 16 - 6.7 * s[0]) / 20; s[0] = -0.6 * yl + 0.2 * (s[0] + 0.6 * yl); s[1] = yl;
  let tot = 0, q = 0;
  for (let i = 0; i < W * H; i += 37) {                        // біле на фото лежить уздовж лінії «тепле—холодне» й не сперечається зі шкірою
    tot++; const r = LIN[src[i * 4]], g = LIN[src[i * 4 + 1]], b = LIN[src[i * 4 + 2]], m = Math.max(r, g, b); if (m > 0.975 || lum(r, g, b) < Math.max(y88, 0.1)) continue; const x = Math.log(r / g), y = Math.log(b / g); if (Math.abs(x + 0.6 * y) > 0.2 || y < -0.8 || y > 0.65) continue;
    const e = Math.exp(-0.5 * (((x - s[0]) / 0.32) ** 2 + ((y - s[1]) / 0.27) ** 2)); if (e > 0.05) { A.push([x, y, e, lum(r, g, b)]); q += e; }
  }
  A.sort((a, b) => Math.abs(a[1]) - Math.abs(b[1])); let c = [0, 0], u = 0, n = 0; for (const a of A) { u += a[2]; if (u > 0.15 * q && u < 0.5 * q) { c[0] += a[0]; c[1] += a[1]; n++; } } if (n) c = c.map(v => v / n); { const d = 0.5 * (c[0] + 0.6 * c[1]); c[0] -= d / 1.36; c[1] -= 0.6 * d / 1.36; }
  q /= tot; const wb = n > 8 ? 0.75 * kb * clamp(q / 0.02) : 0, z = s.map((v, i) => v * (1 - wb) * 0.8 + c[i] * wb), cool = z[1] > 0 ? 0.40 + 0.32 * clamp(s[1] / 0.2) : 1;      // холодне світло лише тоді, коли його видно й на шкірі
   z[0] *= cool; z[1] *= cool; const L = [Math.exp(z[0]), 1, Math.exp(z[1])], y = lum(...L);
  return { L: L.map(v => v / y), white: q > 0.03 ? { Y: med(A.map(a => a[3])), w: clamp((q - 0.03) / 0.07) } : null, dbg: [...s, ...c, q].map(v => +v.toFixed(3)) };
}

function solve(A, b) { const n = b.length; for (let i = 0; i < n; i++) { let p = i; for (let j = i + 1; j < n; j++) if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j; [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]]; const d = A[i][i] || 1e-9; for (let j = i + 1; j < n; j++) { const f = A[j][i] / d; if (!f) continue; for (let k = i; k < n; k++) A[j][k] -= f * A[i][k]; b[j] -= f * b[i]; } } const x = new Array(n).fill(0); for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k < n; k++) s -= A[i][k] * x[k]; x[i] = s / (A[i][i] || 1e-9); } return x; }

// Розмиття саме цього пальця: на фото часто не всі пальці у фокусі. Краї вздовж нормалей контуру (ніготь, складки, край пальця): σ = розмах / (2.507 · найбільший нахил); беру найрізкіші 10%, бо м'які краї — це тіні
function localBlur(n, src, W, H, s0, grain) {
  const R = Math.max(7, 0.32 * n.w), dt = clamp(R / 48, 0.5, 1), m = Math.ceil(R / dt), v = new Float32Array(2 * m + 1), g = new Float32Array(2 * m + 1), S = [], thr = Math.max(16, 8 + 4 * grain);
  const Yq = (x, y) => { x = clamp(x - 0.5, 0, W - 1.001); y = clamp(y - 0.5, 0, H - 1.001); const i = x | 0, j = y | 0, f = x - i, q = y - j, a = p => 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2], p = (j * W + i) * 4; return (a(p) * (1 - f) + a(p + 4) * f) * (1 - q) + (a(p + W * 4) * (1 - f) + a(p + W * 4 + 4) * f) * q; };
  for (let i = 0; i < NP; i += 2) {
    const a = n.P[(i + NP - 1) % NP], b = n.P[(i + 1) % NP], c = n.P[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, tx = (b[0] - a[0]) / l, ty = (b[1] - a[1]) / l;
    for (let k = -m; k <= m; k++) { const x = c[0] + ty * k * dt, y = c[1] - tx * k * dt; v[k + m] = (Yq(x - tx, y - ty) + Yq(x, y) + Yq(x + tx, y + ty)) / 3; }
    for (let k = 1; k < 2 * m; k++) g[k] = v[k + 1] - v[k - 1];
    for (let k = 2; k < 2 * m - 1; k++) { const z = Math.abs(g[k]); if (z < 1.5 || z < Math.abs(g[k - 1]) || z <= Math.abs(g[k + 1])) continue; let p = k, q = k; while (p > 1 && g[p - 1] * g[k] > 0 && Math.abs(g[p - 1]) > 0.1 * z) p--; while (q < 2 * m - 1 && g[q + 1] * g[k] > 0 && Math.abs(g[q + 1]) > 0.1 * z) q++; const A = Math.abs(v[q] - v[p]); if (A > thr) S.push(Math.sqrt(Math.max(0.2, (A / (2.507 * z) * 2 * dt) ** 2 - dt * dt / 3))); }
  }
  n.sigN = S.length; if (S.length < 10) return s0; const e = clamp(pct(S, 0.1), 0.45, 0.13 * n.w), q = e / s0; n.sig0 = e;
  return s0 * (q > 1 ? 1 + (q - 1) * sst(1.2, 1.7, q) : 1 - (1 - q) * sst(0.85, 0.6, q));
}
// Смужка світла, яка вже є на голому нігті (білий вільний край і лунку не рахую): де вона впоперек, як нахилена, звідки докуди. Наш відблиск на цьому нігті стає туди ж
function streak(n) {
  const m = n.resid; let pk = 0, k0 = 0; for (let j = 5; j < LH * 0.66; j++) for (let i = 1; i < LW - 1; i++) { const k = j * LW + i; if (m[k] > pk) { pk = m[k]; k0 = k; } } if (pk < 0.05) return null;
  const seen = new Uint8Array(LW * LH), st = [k0]; seen[k0] = 1; let s = 0, su = 0, sv = 0, v0 = 9, v1 = -9; const A = [];
  while (st.length) { const k = st.pop(), i = k % LW, j = k / LW | 0, U = (i + 0.5) / LW * 2 - 1, V = (j + 0.5) / LH * 2 - 1, q = m[k] - 0.45 * pk; A.push([U, V, q]); s += q; su += q * U; sv += q * V; v0 = Math.min(v0, V); v1 = Math.max(v1, V); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = i + a, y = j + b, z = y * LW + x; if (x >= 0 && y >= 0 && x < LW && y < LH * 0.8 && !seen[z] && m[z] > 0.45 * pk) { seen[z] = 1; st.push(z); } } }
  const U = su / s, V = sv / s; let a = 0, b = 1e-3, wu = 0; for (const [x, y, q] of A) { a += q * (x - U) * (y - V); b += q * (y - V) ** 2; wu += q * (x - U) ** 2; }
  return { U, V, v0, v1, tilt: v1 - v0 > 0.5 ? clamp(a / b, -0.6, 0.6) : 0, wd: 2 * Math.sqrt(wu / s), pk, c: sst(0.06, 0.18, pk) * sst(0.75, 0.45, A.length / (LW * LH)) * sst(1.0, 0.85, Math.abs(U)) * sst(0.56, 0.40, 2 * Math.sqrt(wu / s)) * sst(0.50, 0.32, V) * sst(-0.78, -0.6, V) };
}
function read(n, src, W, H, own) {                             // шкіра навколо, сам ніготь, плавна тінь, залишковий відблиск
  const { x0, y0, rw, rh, D, w } = n, o = [0, 0], sk = [[], [], []], na = [[], [], []], X = [], Y = []; const st = Math.max(1, Math.round(w / 45));
  for (let j = 0; j < rh; j += st) for (let i = 0; i < rw; i += st) {
    const d = D[j * rw + i]; if (d < -0.36 * w) continue; const p = ((y0 + j) * W + x0 + i), q = p * 4, r = LIN[src[q]], g = LIN[src[q + 1]], b = LIN[src[q + 2]], y = lum(r, g, b); uv(n, x0 + i + 0.5, y0 + j + 0.5, o); const [u, v] = o;
    if (d > 0.09 * w) { na[0].push(r); na[1].push(g); na[2].push(b); X.push([1, 0, u * 2 - 1, v * 2 - 1, i, j]); Y.push(Math.log(Math.max(y, 0.002))); } else if (d < -0.08 * w && v > -0.28 && v < 0.74 && !own[p] && r > g * 1.03 && g > b * 0.7 && y > 0.004) { sk[0].push(r); sk[1].push(g); sk[2].push(b); X.push([0, 1, u * 2 - 1, v * 2 - 1, i, j]); Y.push(Math.log(Math.max(y, 0.002))); }
  }
  n.skin = sk[0].length > 30 ? sk.map(med) : null; n.nail = na.map(med); n.nailY = lum(...n.nail);
  const ys = na[0].map((r, i) => lum(r, na[1][i], na[2][i])), a = pct(ys, 0.06), b = pct(ys, 0.32); n.own = na.map(c => med(c.filter((_, i) => ys[i] >= a && ys[i] <= b)));
  // log Y = зсув нігтя/шкіри + площина + слабка кривина; блиск (вище) і складки (нижче) не тягнуть
  let q = [med(Y), med(Y), 0, 0, 0, 0, 0]; const Bz = X.map(x => [x[0], x[1], x[2], x[3], x[2] * x[2], x[3] * x[3], x[2] * x[3]]), reg = [1e-3, 1e-3, 0.03, 0.03, 0.25, 0.25, 0.25];
  for (let it = 0; it < 8 && Y.length > 40; it++) {
    const e = Y.map((y, i) => y - Bz[i].reduce((s, v, k) => s + v * q[k], 0)), sg = Math.max(0.03, med(e.map(Math.abs)) * 1.5), A = [...Array(7)].map((_, i) => { const r = new Array(7).fill(0); r[i] = reg[i] * Y.length; return r; }), b = new Array(7).fill(0);
    for (let i = 0; i < Y.length; i++) { const t = e[i] / sg, nail = Bz[i][0], wt = it ? 1 / (1 + (t * (nail ? (t > 0 ? 1.4 : 0.7) : (t < 0 ? 1.4 : 0.7))) ** 2) : 1; for (let r = 0; r < 7; r++) { const z = wt * Bz[i][r]; b[r] += z * Y[i]; for (let c = 0; c < 7; c++) A[r][c] += z * Bz[i][c]; } }
    q = solve(A, b);
  }
  n.fit = q; const R = new Float32Array(LW * LH), M = new Float32Array(LW * LH);
  Y.forEach((y, i) => { if (!X[i][0]) return; const [, , U, V] = X[i], e = y - Bz[i].reduce((s, v, k) => s + v * q[k], 0), a = clamp((U + 1) / 2 * LW | 0, 0, LW - 1), b = clamp((V + 1) / 2 * LH | 0, 0, LH - 1); R[b * LW + a] += clamp(Math.exp(Math.min(e, 2)) - 1.06, 0, 1.4) * sst(-0.85, -0.55, V) * sst(0.8, 0.55, V); M[b * LW + a]++; });
  let en = 0; for (let i = 0; i < R.length; i++) if (M[i]) { R[i] /= M[i]; en += R[i]; } n.resid = blurN(R, LW, LH, 1.8, Float32Array.from(M, v => v ? 1 : 0)); n.residE = en / (LW * LH);
}

function sharpness(N, src, W, H) {                             // розмиття країв (σ, px) і зерно фото
  const Yq = (x, y) => { x = clamp(x - 0.5, 0, W - 1.001); y = clamp(y - 0.5, 0, H - 1.001); const i = x | 0, j = y | 0, f = x - i, g = y - j, a = p => 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2], p = (j * W + i) * 4; return (a(p) * (1 - f) + a(p + 4) * f) * (1 - g) + (a(p + W * 4) * (1 - f) + a(p + W * 4 + 4) * f) * g; };
  const S = [], G = [];
  for (const n of N) {
    for (let i = 0; i < NP; i += 2) {
      const a = n.P[(i + NP - 1) % NP], b = n.P[(i + 1) % NP], c = n.P[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = (b[1] - a[1]) / l, ny = -(b[0] - a[0]) / l, v = []; for (let t = -5; t <= 5; t += 0.5) v.push(Yq(c[0] + nx * t, c[1] + ny * t));
      let g = 0, k = 0; for (let t = 1; t < v.length - 1; t++) { const d = Math.abs(v[t + 1] - v[t - 1]); if (d > g) { g = d; k = t; } } let lo = 1e9, hi = -1e9; for (let t = Math.max(0, k - 5); t <= Math.min(v.length - 1, k + 5); t++) { lo = Math.min(lo, v[t]); hi = Math.max(hi, v[t]); } if (hi - lo > 22) S.push((hi - lo) / (g * 2.507));
    }
    const { x0, y0, rw, rh, D, w } = n, A = p => 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2];
    for (let j = 1; j < rh - 1; j += 2) for (let i = 1; i < rw - 1; i += 2) { const d = D[j * rw + i]; if (d > -0.08 * w || d < -0.36 * w) continue; const p = ((y0 + j) * W + x0 + i) * 4; if (!(src[p] > src[p + 2] + 6)) continue; G.push(Math.abs(A(p) - (A(p - 4) + A(p + 4) + A(p - W * 4) + A(p + W * 4)) / 4)); }
  }
  return { sig: S.length > 10 ? clamp(pct(S, 0.3), 0.45, 3.2) : 0.8, grain: clamp(pct(G, 0.4) * 1.9 / 1.118 * 0.75, 0, 6) };
}

function pickLight(N, sc, p) {                                 // рука з бібліотеки, чиї відблиски лягають як слабкий блиск голого нігтя і тінь на фото
  if (!LIGHT) return null; const C = [], r = rng(p.seed * 131 + 7), R = N.map(n => unit(n.resid)), en = N.map(n => n.residE), tot = en.reduce((a, b) => a + b, 0) + 1e-6, conf = clamp(med(en) / 0.035);
  for (const h of LIGHT.hands) for (const mir of [0, 1]) {
    if (h.id === p.exclude || (h.r === 0 && p.light == null)) continue;
    if (p.light != null && (h.id !== p.light || (p.mirror != null && +p.mirror !== mir))) continue;
    let c = 0, g = 0, ar = 0, bad = 0;
    N.forEach((n, i) => {
      const k = pickNail(h, n, mir), z = h.nails[k], m = z.un || (z.un = unit(z.lo)); let s = 0; for (let b = 0; b < LH; b++) for (let a = 0; a < LW; a++) s += R[i][b * LW + a] * m[b * LW + (mir ? LW - 1 - a : a)];
      c += s * en[i] / tot; const gx = z.q[1] * (mir ? -1 : 1), gy = z.q[2]; g += Math.exp(-(((n.fit[2] - gx) ** 2 + (n.fit[3] - gy) ** 2) / 0.09)); ar += Math.abs(Math.log(n.ar / z.ar)); if (z.w < n.w * 0.55) bad++;
    });
    g /= N.length; ar /= N.length; bad /= N.length; C.push({ h, mir, c, g, score: 1.2 * c * conf + 0.35 * g - 0.3 * ar - 0.25 * bad + 0.3 * clamp((h.pk - 0.12) / 0.35) + [-0.5, -0.4, -0.1, 0][h.r ?? 2] - 0.5 * sst(1.3, 0.92, h.cr) + 0.4 * r() });
  }
  C.sort((a, b) => b.score - a.score); return C[0] || null;
}
function pickNail(h, n, mir) {
  const k = h.nails.length, t = Math.round(clamp(mir ? 1 - n.pos : n.pos) * (k - 1)); if (!h.ok) { const e = h.nails.map(z => pct(z.k, 0.97)), m = Math.max(...e); h.ok = e.map(v => v > 0.55 * m); }
  for (let d = 0; d < k; d++) for (const i of [t - d, t + d]) if (i >= 0 && i < k && h.ok[i]) return i; return t;
}
// плавний одновимірний шум −1…1 (нерівності лаку, край кутикули)
const wave = seed => { const r = rng(seed), a = Array.from({ length: 64 }, () => r() * 2 - 1); return x => { x = (x % 64 + 64) % 64; const i = x | 0, f = x - i, t = f * f * (3 - 2 * f); return a[i] * (1 - t) + a[(i + 1) % 64] * t; }; };

// ---------- відблиск: відбиття лампи чи вікна на опуклому гладкому нігті ----------
// На руці один тип світла (частки зі 422 справжніх нігтів): a — спалах чи лампа, маленькі чіткі плями; b — вікно, широка бліда смуга вздовж боку;
// c — тонка чітка лінія; d — без окремого відблиску, лише м'який перехід. Бібліотека docs/light дає бік і силу; форму рахуємо, бо карта блиску з чужого фото ряба.
function glints(N, src, W, H, own) {                            // частка шкіри навколо нігтів під дрібними білими плямами: спалах або лампа, а не вікно
  const F = [];
  for (const n of N) {
    const c = Math.max(1, n.w / 34), G = 96, Y = new Float32Array(G * G), K = new Float32Array(G * G), S = new Float32Array(G * G);
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const x = Math.round(n.cx + (i - G / 2) * c), y = Math.round(n.cy + (j - G / 2) * c), k = j * G + i; if (x < 0 || y < 0 || x >= W || y >= H || own[y * W + x]) continue; const p = (y * W + x) * 4, r = LIN[src[p]], g = LIN[src[p + 1]], b = LIN[src[p + 2]]; Y[k] = lum(r, g, b); K[k] = r > g * 1.06 && g > b * 0.75 && Y[k] > 0.01 ? 1 : 0; S[k] = r / (b + 1e-3); }
    const A = blurN(Y, G, G, 4, K), Q = blurN(S, G, G, 4, K), D = blurN(K, G, G, 4); let a = 0, m = 0; for (let k = 0; k < G * G; k++) if (D[k] > 0.55 && Y[k]) { a++; if (Y[k] > 1.6 * A[k] && Y[k] > A[k] + 0.12 && S[k] < 0.86 * Q[k]) m++; } if (a > 400) F.push(100 * m / a);
  }
  return F.length ? med(F) : 0;
}
const KSALT = 116547;
function lightKind(N, sc, gn = 0) {
  let x = 7; for (const n of N) x = Math.imul(x ^ Math.round(n.cx * 3.1 + n.cy * 7.7), 16777619) >>> 0; const h = rng((x ^ KSALT) % 1000003 >>> 0), hard = clamp((gn - 0.2) / 0.9);     // блискучі плями на шкірі = тверде світло
  const q = [0.32 + 2 * hard, 0.40 * (1 - hard), 0.12 * (1 - hard), 0.16 * (1 - hard)], t = h() * (q[0] + q[1] + q[2] + q[3]); let k = 0, a = q[0]; while (t > a && k < 3) a += q[++k];
  return { kind: 'abcd'[k], hard, gn, x, seed: x % 1000003 };
}
const meanY = A => { let s = 0, m = 0; for (let i = 0; i + 2 < A.length; i += 111) { s += lum(A[i], A[i + 1], A[i + 2]); m++; } return s / Math.max(1, m); };      // середня яскравість малюнка: світлий френч малюю як світлий лак
function sides(n) {                                            // справжні боки нігтя на кожній висоті: відблиск гнеться за ними
  const T = 20, Q = n.uvPoly, l = new Float32Array(T + 1), r = l.slice();
  for (let k = 0; k <= T; k++) { const v = clamp(k / T, 0.03, 0.97); let a = 9, b = -9; for (let i = 0; i < Q.length; i++) { const p = Q[i], q = Q[(i + 1) % Q.length]; if ((p[1] - v) * (q[1] - v) <= 0 && p[1] !== q[1]) { const x = p[0] + (v - p[1]) / (q[1] - p[1]) * (q[0] - p[0]); if (x < a) a = x; if (x > b) b = x; } } l[k] = a < 9 ? a : 0; r[k] = b > -9 ? b : 1; }
  const L = blurN(l, T + 1, 1, 1.6), G = blurN(r, T + 1, 1, 1.6);
  return (u, v) => { const t = clamp(v) * T, i = Math.min(T - 1, t | 0), f = t - i, a = L[i] * (1 - f) + L[i + 1] * f, b = G[i] * (1 - f) + G[i + 1] * f; return (u - 0.5 - 0.6 * ((a + b) / 2 - 0.5)) / (0.5 * (0.5 + 0.5 * clamp(b - a, 0.4, 1.1))); };
}
// -> F.at(u, v): F.ks — чітке відбиття, F.km — широкий полиск, F.kn — м'яке світіння поруч, F.g — перехід від світлого боку до темного
function mirror(n, z, lt, sc, p, w) {
  const r = rng(p.seed * 977 + n.idx * 31 + n.hand), h = rng(sc.kind.seed * 3 + 11), kind = p.kind || sc.kind.kind, side = sides(n), sg = lt && lt.mir ? -1 : 1, F = { ks: 0, km: 0, kn: 0, g: 0 };
  const lu = sc.dir[0] * n.vx + sc.dir[1] * n.vy, lv = sc.dir[0] * n.ux + sc.dir[1] * n.uy, cu = z ? z.cen[0] * sg : 0, cv = z ? z.cen[1] : 0, sd = lu + 0.6 * cu < 0 ? -1 : 1;
  const [h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11, h12, h13, h14] = Array.from({ length: 14 }, h), be = (Math.atan2(n.uy, n.ux) - n.mean + (h1 - 0.5) * 0.5) * (n.str ? 1 - n.str.c : 1), co = Math.cos(be), si = Math.sin(be), B = 0.17 + 0.09 * r(), tw = (r() - 0.5) * 0.07, f1 = r() * 6.3, f2 = r() * 6.3;
  const sl = v => B * (2 * v - 1) + 0.5 * sst(0.92, 1.03, v) - 0.6 * sst(0.09, -0.03, v), str = 1.1 * (0.78 + 0.45 * clamp((lt ? lt.h.pk : 0.3) / 0.5)) * Math.pow(sc.E, -0.3) * (0.86 + 0.28 * r()), so = 0.7 + (0.016 + 0.07 * Math.pow(1 - p.gloss, 2)) * w * (0.45 + 1.2 * h8 * h8);
  const iw = wave(sc.kind.seed % 9973 + 17), iv = wave(p.seed * 7 + n.idx * 5 + 2), ia = (0.005 + 0.040 * h9 * h9) * w, nv = 0.2 + 0.6 * r(), nh = 0.07 + 0.12 * r(), nd = h14 < 0.6 ? (0.015 + 0.045 * h9) * (r() < 0.6 ? 1 : 0.2) : 0, t3 = 0.26 + 0.36 * h13 + 0.08 * (r() - 0.5), zn = h12 < 0.8 ? 0.35 + 0.35 * h14 : 0;      // відбите довкілля не має ідеально рівних меж
  // відблиск на цьому нігті: якщо на голому нігті вже видно смужку світла — туди ж; якщо ні, то на кожному нігті трохи інакше, а десь на кожному п'ятому майже нема
  const sk = n.str, cS = sk ? sk.c : 0, rv = rng(p.seed * 313 + n.idx * 71 + 5); rv(); rv(); const Vs = sk ? sk.V : 0, Qs = sk ? clamp(side((sk.U + 1) / 2, (Vs + 1) / 2), -0.8, 0.8) : 0, sh = cS > 0.5 && Math.abs(Qs) > 0.04 ? Math.sign(Qs) : sd, tq = sk ? cS * clamp(sk.tilt, -0.35, 0.35) : 0, wk = rv() < 0.22 && cS < 0.5 ? 0.2 + 0.2 * rv() : 0.8 + 0.4 * rv(), mx = (a, b) => a + (b - a) * cS;
  let U0, V0, L = [], glow = 0;
  if (kind === 'a') {                                          // [x, y, пів-ширина, пів-довжина, округлість, яскравість] у просторі нахилу
    const t = h2 * h2 * 1.05, zs = 0.8 + 0.45 * rv(), a = (0.034 + 0.062 * t) * zs, b = (0.022 + 0.058 * t) * zs * (0.85 + 0.35 * rv()), end = h3 < 0.42 ? 0.21 : h3 < 0.75 ? 0.77 : 0.5;
    U0 = clamp(0.30 * lu + 0.40 * cu + (r() - 0.5) * 0.24, -0.55, 0.55); V0 = clamp(end + 0.07 * lv + (r() - 0.5) * 0.16, 0.12, 0.88); U0 = clamp(mx(U0 + 0.2 * (rv() - 0.5), Qs), -0.65, 0.65); V0 = clamp(mx(V0 + 0.16 * (rv() - 0.5), (Vs + 1) / 2), 0.12, 0.88); glow = 0.30 - 0.18 * t;
    if (t > 0.45 && h4 < 0.4) L = [[-0.58 * a, 0, 0.47 * a, b, 0.6, 1], [0.58 * a, 0.004, 0.47 * a, 0.92 * b, 0.6, 0.8]]; else if (t > 0.45 && h4 < 0.6) L = [[0, 0, a, b, 1, 1], [0.005, -0.005, 0.5 * a, 0.58 * b, 1, -0.7]]; else if (h4 > 0.8) L = [[-1.15 * a, 0.01, 0.30 * a, 0.8 * b, 0.8, 0.8], [-0.1 * a, 0, 0.42 * a, b, 0.7, 1], [1.05 * a, -0.012, 0.22 * a, 0.6 * b, 0.9, 0.65]]; else L = [[0, 0, a, b, t > 0.4 ? 0.7 : 1, 1]];
    if (cS > 0.5) L = [[0, 0, a * 0.85, b + (clamp((sk.v1 - sk.v0) * 0.36 * B, 0.02, 0.15) - b) * 0.75, 0.9, 1]];      // смужка вздовж нігтя, як на самому фото
    for (const m of L) if (m[5] > 0) m[5] *= 1 - 0.22 * t * h10;
    if (h5 < 0.55 && rv() < (cS > 0.5 ? 0.35 : 0.7)) { const y = sl(clamp(V0 + (V0 < 0.5 ? 1 : -1) * (0.22 + 0.34 * h6), 0.08, 0.92)) - sl(V0); L.push([0.03 * (h7 - 0.5), y, 0.55 * a + 0.008, 0.45 * b + 0.006, 1, 0.55 + 0.4 * h7]); }
  } else { U0 = sd * (kind === 'b' ? 0.46 + 0.16 * h2 : 0.34 + 0.34 * h2) + (r() - 0.5) * 0.14; U0 = mx(U0, Qs); V0 = 0.5; }
  const X0 = 0.85 * U0, Y0 = sl(V0) + tw * U0, px = 1.7 / w, py = 2 * B / n.L, pa = Math.hypot(co * px, si * py), pb = Math.hypot(si * px, co * py);
  // b і c: відбите вікно вздовж світлого боку; зовні йде за контуром нігтя, всередині рівний край
  const B2 = kind === 'b' || kind === 'd', so2 = kind === 'd' ? 1.3 * so + 0.012 * w : so, t1a = (B2 ? 0.065 + 0.125 * h2 : 0.07 + 0.12 * h2) + 0.03 * (r() - 0.5), wda = B2 ? (0.09 + 0.21 * h3) * (0.8 + 0.4 * r()) : 0.018 + 0.022 * h3, vaa = B2 ? (h4 < 0.6 ? -1 : 0.10 + 0.22 * r()) : 0.03 + 0.17 * r(), vba = h5 < 0.45 ? 2 : 0.50 + 0.40 * r(), gain = kind === 'd' ? 0.055 + 0.05 * h6 : B2 ? 0.06 + 0.26 * h6 * h6 + 0.06 * h7 : 0.28 + 0.4 * h6;
  const wS = sk ? clamp(1.74 * Math.sqrt(Math.max(0.0009, (sk.wd / 2) ** 2 - 0.0225)), B2 ? 0.07 : 0.02, B2 ? 0.30 : 0.05) : 0, wd = wda * (1 - 0.6 * cS) * (0.8 + 0.4 * rv()) + 0.6 * cS * wS, t1 = clamp(mx(t1a + 0.08 * (rv() - 0.4), (1 - Math.abs(Qs)) / 2 - wd / 2), 0.045, 0.46);
  const e1 = rv(), e2 = rv(), va = cS > 0.5 ? (sk.v0 < -0.45 ? -1 : (sk.v0 + 1) / 2 - 0.05) : e1 < 0.3 ? 0.08 + 0.30 * rv() : vaa, vb = cS > 0.5 ? (sk.v1 > 0.4 ? 2 : (sk.v1 + 1) / 2 + 0.08) : e2 < 0.45 ? 0.48 + 0.42 * rv() : vba;
  const slant = (h7 - 0.5) * 0.14 + (r() - 0.5) * 0.06, gr = (h10 - 0.4) * 1.0, bar = kind === 'b' && h8 > 0.68, vc = kind === 'b' && h11 < 0.42 ? 0.28 + 0.34 * h14 + 0.12 * r() : 9, thin = kind === 'b' && h11 > 0.6 ? 0.25 + 0.3 * h14 : 0;
  const cd = mx(0.46 + 0.22 * (rv() - 0.5), clamp(Math.abs(Qs), 0.05, 0.7));
  F.at = (u, v, dd) => {
    const Q = side(u, v), e = sst(1.03, 0.94, Math.abs(Q)), X = 0.85 * (Q - tq * (2 * v - 1 - Vs)) + 0.010 * Math.sin(3.4 * v + f1) - X0, Y = sl(v) + tw * Q + 0.05 * Q * Q * (2 * v - 1) + 0.006 * Math.sin(2.2 * Q + f2) - Y0, t = (1 - sh * (Q - tq * (2 * v - 1 - Vs))) / 2 * w, wb = ia * (iw(4.3 * v + 3) + 0.5 * iv(9 * v + 1)); let k = 0, gw = 0; if (dd === undefined) dd = Math.min((1 - Math.abs(Q)) * w / 2, v * n.L, (1 - v) * n.L);
    if (kind === 'a') {
      const a = X * co + Y * si, b = Y * co - X * si;
      for (const m of L) { const hx = m[2] / pa, hy = m[3] / pb, rr = m[4] * Math.min(hx, hy), ax = a / pa - m[0] / pa, by = b / pb - m[1] / pb, qx = Math.abs(ax) - hx + rr, qy = Math.abs(by) - hy + rr, d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr + Math.min(0.45 * ia, 0.22 * Math.min(hx, hy)) * iw(13 * ax / w + 8 * by / w + 7), s1 = Math.min(so, 0.7 + 0.8 * Math.min(hx, hy)); if (m[5] > 0) gw = Math.max(gw, m[5] * Math.exp(-Math.max(0, d) / (0.05 * w))); const t = clamp(0.5 + 0.5 * by / hy), sf = s1 * (1 + 0.9 * t * t); if (d >= sf) continue; const c = sst(sf, -sf, d) * (1 - 0.22 * t * t); k = m[5] < 0 ? k * (1 + m[5] * c) : Math.max(k, m[5] * c); }
      F.ks = (k + glow * gw * (1 - k)) * str * e * wk;
    } else {
      const x1 = Math.min(t, dd * 1.12) - t1 * w, x2 = (t1 + wd + slant * (v - 0.5)) * w + wb - nd * w * sst(1.7 * nh, 0.5 * nh, Math.abs(v - nv)) - t; k = sst(-so2, so2, x1) * sst(-so2, so2, x2) * (va < 0 ? 1 : sst(-1.6 * so, 1.6 * so, (v - va) * n.L + 0.3 * x1)) * (vb > 1 ? 1 : sst(-1.6 * so, 1.6 * so, (vb - v) * n.L + 0.2 * x2));
      k *= (1 - 0.3 * clamp(x1 / (wd * w))) * (gr > 0 ? 1 - gr * v : 1 + gr * (1 - v)); if (bar) k *= 1 - 0.75 * sst(0.014 * w + so, 0.014 * w - so, Math.abs(x1 - 0.55 * wd * w)); if (vc < 1) k *= 1 - 0.6 * sst(0.020 * w + 1.4 * so, 0.020 * w - 1.4 * so, Math.abs((v - vc) * n.L - 0.25 * x1));
      k *= gain; if (thin) k = Math.max(k, thin * sst(-so, so, x1 + 0.030 * w) * sst(so, -so, x1 + 0.004 * w) * sst(0.05, 0.2, v) * sst(0.98, 0.8, v) * sst((t1 + 0.09) * w, (t1 + 0.03) * w, t)); F.ks = k * (0.8 + 0.4 * str) * wk;
    }
    F.km = Math.exp(-(X * X / 0.34 + Y * Y / 0.16)) * e; F.kn = kind === 'a' ? Math.exp(-(X * X / 0.055 + Y * Y / 0.03)) * e : kind === 'd' ? e * Math.exp(-(((sh * Q - cd) / (sh * Q > cd ? 0.36 : 0.44)) ** 2)) * (0.62 + 0.38 * sst(1.05, 0.25, v) * sst(-0.1, 0.25, v)) : 0.8 * Math.exp(-(X * X) / 0.07) * e; F.kn *= 0.35 + 0.65 * Math.min(1, wk); F.g = sd * Q; if (zn) F.kn *= 1 - zn * (kind === 'd' ? 0.6 : 1) + (kind === 'd' ? 0.8 : 1.35) * zn * sst(1.3 * so, -1.3 * so, t - (t3 + 0.8 * slant * (v - 0.5)) * w - 1.4 * wb); return F;
  };
  F.map = () => { const W = 32, H = 48, a = new Float32Array(W * H); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { F.at((i + 0.5) / W, (j + 0.5) / H); a[j * W + i] = 0.30 * F.km + 0.25 * Math.min(1, F.ks); } return { a, w: W, h: H, mir: 0 }; };
  // хром (за справжніми 2305, 2476, 214): широка світла зона, поруч м'яке потемніння, на частині нігтів його майже нема; шкіра пальця відбивається поступово з одного боку; уздовж нігтя тонкі штрихи.
  // Темне в дзеркалі — це саме довкілля: що світліше фото, то світліша й темна зона (пересвічене фото її майже не має)
  const hc = rng(sc.kind.seed * 5 + 78); hc(); hc(); hc(); const [g1, g2, g3, g4, g5, g6, g7, g8, g9] = Array.from({ length: 9 }, hc), am = sc.amb ? clamp(sc.amb[0] / sc.amb[1]) : 0.3, ov = sst(0.9, 1.1, sc.E);
  const yd = (0.075 + 0.32 * am) * (1 - ov) + 0.55 * ov, dn = (0.5 + 0.5 * g1) * (r() < 0.25 ? 0.2 : 0.7 + 0.3 * r()) * (0.6 + 0.4 * p.shadow / 0.7), m1 = 0.10 + 0.34 * g2 + 0.18 * (r() - 0.5), wi = 0.22 + 0.16 * g3, wo = 0.26 + 0.28 * g4, kb = 2.2 + 2.4 * g8 * Math.min(1.3, p.gloss / 0.45), m2 = m1 - wi - 0.12 - 0.16 * g5 + 0.12 * (r() - 0.5), wz = 0.13 + 0.13 * g6 + 0.04 * r();
  const yf = (0.24 + 0.16 * g7 + 0.11 * am) * (1 - ov) + 0.66 * ov, v0 = -0.1 + 0.45 * r(), cf = 0.35 + 0.65 * r(), a3 = (0.06 + 0.18 * g8) * p.gloss / 0.45, m3 = m2 - wz - 0.16 - 0.1 * r(), a4 = (0.18 + 0.42 * g9) * p.gloss / 0.45, m4 = m1 + 0.10 * (r() - 0.5), w3 = 0.09 + 0.07 * g2, w4 = 0.07 + 0.08 * g5, tl = (r() - 0.5) * 0.30, kt = 0.4 + 0.6 * g6, ks0 = 0.30 + 0.25 * g7, wv = 0.02 + 0.03 * g3;
  const gs = (x, k) => Math.exp(-Math.pow(Math.abs(x), k));
  F.env = (u, v, d, o) => {
    const Q = side(u, v), z = 2 * v - 1, s = sd * Q + tl * z * 0.5 + 0.08 * z * z * sd * Q + 0.05 * Math.sin(2.1 * v + f1) + wv * iw(1.7 * v + 9) + 0.012 * iv(7 * v + 3 * Q), b1 = gs((s - m1) / (s > m1 ? wo : wi), kb), dz = dn * gs((s - m2) / wz, 1.9) * (1 - cf * sst(v0 + 0.35, v0, v));
    const ft = sst(-0.45, -1.05, s), st = 0.036 * iv(11 * Q + 0.8 * Math.sin(1.7 * v + f2) + 20) + 0.030 * iv(25 * Q + 1.2 * v + 41) + 0.028 * iv(3 * v + 47 * Q);
    let y = (yf * (1 - 0.35 * ft) + (0.98 - yf) * b1) * (1 - dz) + yd * dz + a3 * gs((s - m3) / w3, 2) * (1 - 0.5 * ft) * sst(0.0, 0.35, v) * sst(1.25, 0.6, v) + a4 * gs((s - m4) / w4, 2) * sst(1.05, 0.55, v) * sst(-0.05, 0.25, v);
    const cu = sst(0.16, 0.02, d / w) * sst(0.6, 0.15, v), ed = Math.exp(-((d / (0.045 * w)) ** 2)); y *= Math.exp(st) * (1 - (0.16 + 0.24 * p.edge) * ed) * (1 - 0.18 * cu);
    o[0] = y + 0.05 * sst(0.05, 0.015, d / w) * sst(0.75, 0.92, v); o[1] = clamp(ks0 * sst(0.1, -1.0, s) + 0.30 * cu + 0.48 * dz * (1 - ov) + 0.18 * sst(0.75, 1.0, s)); o[2] = kt * (dz * 0.9 + 0.35 * sst(0.0, -0.6, s) - 0.8 * sst(m1 + 0.2, m1 + wo + 0.25, s)); return o;
  };
  F.lamp = kind === 'a' ? 0.4 * sc.kind.hard : 0;
  F.soft = kind === 'd'; F.lean = kind === 'd' ? 0.17 : kind === 'b' ? 0.08 : 0.04; return F;
}

// ---------- сам ніготь ----------

const ld0 = (sc, n) => sc.dir[0] * n.vx + sc.dir[1] * n.vy;   // з якого боку нігтя світло (−1…1)
const bil = (a, w, h, x, y) => { x = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x; y = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y; const i = x | 0, j = y | 0, f = x - i, g = y - j, p = j * w + i; return (a[p] * (1 - f) + a[p + 1] * f) * (1 - g) + (a[p + w] * (1 - f) + a[p + w + 1] * f) * g; };
const px3 = (src, W, H, x, y, o3) => { x = clamp(x, 0, W - 1.001); y = clamp(y, 0, H - 1.001); const i = x | 0, j = y | 0, f = x - i, g = y - j, q0 = (j * W + i) * 4; for (let k = 0; k < 3; k++) o3[k] = (LIN[src[q0 + k]] * (1 - f) + LIN[src[q0 + 4 + k]] * f) * (1 - g) + (LIN[src[q0 + W * 4 + k]] * (1 - f) + LIN[src[q0 + W * 4 + 4 + k]] * f) * g; };
const soft = x => x < 0.82 ? x : 0.82 + 0.18 * (1 - Math.exp(-(x - 0.82) / 0.2));

function paintNail(n, spec, img, out, own, sc, lt, p) {
  const W = img.width, src = img.data, dst = out.data, { x0, y0, rw, rh, D, w } = n, { E, L } = sc, Lk = L.map((v, i) => Math.pow(v, 0.35) * [0.96, 1, 1.07][i]), Eh = E * n.loc;
  const z = lt && lt.h.nails[pickNail(lt.h, n, lt.mir)], fit = n.fit, q = z ? z.q : [1, 0, 0, 0, 0, 0], sg = lt && lt.mir ? -1 : 1, Mi = mirror(n, z, lt, sc, p, w);
  if (spec.color === 'own') spec = { ...spec, rgb: n.own };
  const a = drawArt(spec, { ar: n.ar, uv: n.uvPoly, seed: p.seed * 17 + n.finger * 5 + n.hand, finger: n.finger, w, Km: Mi.map() }), aw = a.w, ah = a.h;
  const lu = ld0(sc, n), rk = rng(p.seed * 977 + n.idx * 31 + n.hand), la = a.rgb.length === 3 ? lum(...a.rgb) : meanY(a.rgb), dk = 1 - sst(0.12, 0.5, la);
  const mt = { sh: 0.22 * Math.sin(p.seed * 1.7 + (lt ? lt.h.id : 1)), ph: p.seed * 0.9 + n.idx * 0.35 };
  const sk0 = (n.skin || sc.skin).map(v => v * 0.8), base = n.under, ld = sc.dir, rimW = Math.max(0.8, 0.02 * w), sh = 1.4 * Math.pow(p.shadow / 0.7, 1.6), eg = p.edge * 2 * (p.edge > 0.5 ? 1 + 1.2 * (p.edge - 0.5) : 1), gl = (p.gloss * 2) ** 1.15;
  const ns = n.sig || sc.sig, lim = Math.max(3.2, 1.32 * ns + 0.5), ss = clamp(Math.round(200 / w), 1, 5), off = 0.3 + 0.004 * w, P = [0, 1, 2].map(() => new Float32Array(rw * rh)), M = new Float32Array(rw * rh), CV = a.cov ? new Float32Array(rw * rh) : null, o = [0, 0], c = [0, 0, 0], me3 = [0, 0, 0], Ysk = lum(...sc.skin), Em = Math.max(Eh, sc.amb ? Math.min(1.05, 0.78 * sc.amb[1]) * n.loc : 0);
  const sheer = spec.sheer && n.nat && !sc.own0, b0 = [0, 0, 0];      // прозора основа на голому нігті: під нею сам ніготь із фото
  const w1 = wave(p.seed * 53 + n.idx * 7 + 3), w2 = wave(p.seed * 91 + n.idx * 13 + 5);
  const lp = sst(0.18, 0.5, la), wF = 0.35 + 0.45 * lp, wQ = 0.85 - 0.6 * lp;      // темний лак: об'єм із бібліотеки; світлий: тінь самого цього нігтя, інакше виходять сірі смуги, яких на фото нема
  const cast = (a, t) => Math.sign(a) * Math.max(0, Math.abs(a) - t), c2 = n.bare ? cast(fit[2], 0.22) * (1 - wF) : 0, c3 = n.bare ? cast(fit[3], 0.22) * (1 - wF) : 0;      // перепад, більший за звичайний об'єм нігтя, це тінь, що впала на руку: її лак повторює повністю
  const vol = (U, V) => { const Ul = U * sg, f = fit[2] * U + fit[3] * V + Math.min(fit[4], 0.1) * (U * U - 0.33) + Math.min(fit[5], 0.15) * (V * V - 0.33) + fit[6] * U * V, s1 = clamp(q[0] + q[1] * Ul + 0.3 * q[2] * V + Math.min(q[3], 0) * U * U + 0.35 * Math.min(q[4], 0.1) * V * V + 0.5 * q[5] * Ul * V, 0.55, 1.5); return Math.exp(clamp((wF * f + wQ * Math.log(s1) - 0.34 * Math.abs(U * U * U) * clamp(0.5 - 0.75 * lu * Math.sign(U), 0.1, 1.1)) * sh * (1 - 0.4 * sst(0.25, 0.7, la)) + c2 * U + c3 * V, -1.6, 0.7)); };
  // мат у кольорі шкіри: відтінок помітно ближчий до цієї руки (інакше поруч із рожевою шкірою виходить глина) і широкий дуже м'який полиск матового топу, 4…6 L* упоперек
  const mat = spec.finish === 'matte', nq = mat && a.rgb.length === 3 ? a.rgb[0] / (a.rgb[1] + 1e-4) : 0, nude = sst(1.2, 1.5, nq) * sst(3.4, 2.6, nq) * sst(0.15, 0.3, la);
  if (nude) { const f = a.rgb.map((v, i) => v * L[i]), y0 = lum(...f), d = f.map(v => v / y0 - 1), e = sc.skin.map(v => v / Ysk - 1), nd = Math.hypot(...d), k = 0.5 * nude * sst(0.04, 0.2, Math.hypot(...e)), g = d.map((v, i) => v * (1 - k) + k * e[i] * nd / (Math.hypot(...e) + 1e-6)), t = g.map(v => 1 + v * nd / (Math.hypot(...g) + 1e-6)), y1 = lum(...t); a.rgb = t.map((v, i) => Math.max(0.01, v / y1 * y0 / L[i])); }      // насиченість лаку та сама, обертаю лише відтінок
  const volM = (U, V) => Math.exp((clamp(0.5 * fit[2], -0.14, 0.14) * U + clamp(0.5 * fit[3], -0.09, 0.09) * V - 0.16 * U * U - 0.05 * Math.pow(Math.abs(U), 5) - 0.04 * V * V) * (0.5 + p.shadow)), volS = !mat ? vol : nude ? (U, V) => Math.pow(volM(U, V), 1 - 0.3 * nude) : volM;
  const Ts = (n.skin || sc.skin).map((v, i) => v / L[i]), Tk = Ts.map((v, i) => clamp(v / (lum(...Ts) + 1e-6), i ? 0.35 : 1, i ? 1 : 1.7));      // колір шкіри без кольору світла
  const kc = Mi.soft ? 0.042 + 0.09 * sst(0.05, 0.4, la) : 0.018 + 0.055 * sst(0.02, 0.14, la);
  let vm = 0; for (let j = 0; j < 9; j++) for (let i = 0; i < 9; i++) vm += volS(i / 4 - 1, j / 4 - 1) / 81;     // об'єм не змінює середню яскравість лаку
  for (let j = 1; j < rh - 1; j++) for (let i = 1; i < rw - 1; i++) {
    const k = j * rw + i, d0 = D[k]; if (d0 < -lim - off) continue; const gx = (D[k + 1] - D[k - 1]) / 2, gy = (D[k + rw] - D[k - rw]) / 2; let R = 0, G = 0, B = 0, cvs = 0;
    for (let b = 0; b < ss; b++) for (let e = 0; e < ss; e++) {
      const fx = (e + 0.5) / ss - 0.5, fy = (b + 0.5) / ss - 0.5, d = Math.max(0, d0 + gx * fx + gy * fy); uv(n, x0 + i + 0.5 + fx, y0 + j + 0.5 + fy, o); const u = o[0], v = o[1], U = clamp(u * 2 - 1, -1, 1), V = clamp(v * 2 - 1, -1, 1), Ul = U * sg;
      // об'єм: тінь самої руки + тінь справжнього нігтя з бібліотеки
      let S = volS(U, V) / vm * (1 + 0.016 * w1(U * 2.6 + V * 1.1 + 9) + 0.014 * w2(V * 3.1 * n.ar - U * 0.8 + 20));      // лак лягає не ідеально рівно
      const rim = Math.exp(-(d / rimW) * (d / rimW)), rn = 0.5 + 0.5 * Math.sin(5.1 * U + 3.3 * V + n.idx * 1.7) * Math.cos(2.7 * V - 1.9 * U + n.idx), dot = -(gx * ld[0] + gy * ld[1]);       // валик краю: світліший до світла, темніший від нього
      { const sd = sst(0.35, 0.85, Math.abs(U)), q2 = d / ((0.036 + 0.034 * sd) * w); S *= 1 - (1 - lp * (0.4 + 0.35 * Math.max(0, dot))) * (1 - lp * sst(0.70, 0.90, v)) * (0.12 + 0.88 * eg) * (0.13 + 0.13 * sd) * (1 - 0.45 * dot) * Math.exp(-q2 * q2); }
      S *= 1 + eg * rim * rn * (v < 0.86 ? 0.16 * dk + 0.16 * dot : 0.1 * dot) * (0.45 + 0.55 * dk);
      // відблиск
      Mi.at(u, v, d); const ks = Mi.ks, km = Mi.km; S *= 1 + Mi.lean * Math.min(1.5, gl) * Mi.g;
      // малюнок
      const tx = u * aw - 0.5, ty = v * ah - 0.5, A = i3 => a.rgb.length === 3 ? a.rgb[i3] : 0; let wt = 0, r, g, bb, op = 1, me = 0, ro = a.rough || 0, sp = 0, hs = 0;
      if (a.rgb.length === 3) { r = A(0); g = A(1); bb = A(2); } else { smp3(a.rgb, aw, ah, tx, ty, c); r = c[0]; g = c[1]; bb = c[2]; }
      op = typeof a.op === 'number' ? a.op : bil(a.op, aw, ah, tx, ty); if (a.metal) me = typeof a.metal === 'number' ? a.metal : bil(a.metal, aw, ah, tx, ty); if (a.spark) sp = bil(a.spark, aw, ah, tx, ty); if (a.roughMap) ro = bil(a.roughMap, aw, ah, tx, ty);
      { const y = lum(r, g, bb), c0 = (Math.max(r, g, bb) - y) / (y + 1e-4) / 0.9, m = 1 + (sc.sat - 1) * Math.exp(-c0 * c0) * (1 - me); r = y + (r - y) * m; g = y + (g - y) * m; bb = y + (bb - y) * m; wt = sst(0.42, 0.78, y); }
      if (a.bump) { const hx = bil(a.bump, aw, ah, tx + 1, ty) - bil(a.bump, aw, ah, tx - 1, ty), hy = bil(a.bump, aw, ah, tx, ty + 1) - bil(a.bump, aw, ah, tx, ty - 1), lx = ld[0] * n.vx + ld[1] * n.vy, ly = ld[0] * n.ux + ld[1] * n.uy; hs = -(hx * lx + hy * ly); S *= clamp(1 + hs * 1.6, 0.35, 1.7); }
      const spec = gl * ((1 - ro) * ks * (a.gloss ?? 1) + ro * (nude ? nude * 0.105 / Math.sqrt(gl) * Math.exp(-(((Mi.g - 0.24) / 0.46) ** 2) - (((v - 0.42) / 0.5) ** 2)) : km * (0.035 + 0.05 * dk)) + (1 - ro) * Mi.kn * kc) + (1 - ro) * eg * 0.04 * rim * rn * (0.15 + 0.85 * Math.max(0, dot)) * (v < 0.9 ? 1 : 0.4) + (hs > 0 ? (1 - ro) * hs * hs * 0.8 : 0);
      const ln = op < 0.97 ? sst(0.25, 0.1, v - 0.05 * U * U) * sst(0.75, 0.35, Math.abs(U)) : 0, un = 0.94 + 0.16 * ln + 0.05 * V, ug = 1 + 0.07 * ln - 0.03 * (1 - V * V), e0 = Eh * (1 + (sc.Ew - 1) * wt * op) * Math.pow(S, S < 1 ? 1 - 0.45 * wt * op : 1), y1 = 1 - op, ws = S < 1 ? (1 - dk) * (1 - S) : 0; let cr, cg, cb; if (sheer && op < 0.995) { px3(src, W, img.height, x0 + i + fx, y0 + j + fy, b0); cr = r * L[0] * op * e0 + b0[0] * y1; cg = g * L[1] * op * e0 + b0[1] * y1; cb = bb * L[2] * op * e0 + b0[2] * y1; } else { cr = (r * L[0] * op + base[0] * y1 * un) * e0; cg = (g * L[1] * op + base[1] * y1 * un * ug) * e0; cb = (bb * L[2] * op + base[2] * y1 * un * ug) * e0; }
      if (ws > 0) { const t = 1.1 * ws, y = lum(cr, cg, cb); cr *= 1 + t * (Tk[0] - 1); cg *= 1 + t * (Tk[1] - 1); cb *= 1 + t * (Tk[2] - 1); const m = y / (lum(cr, cg, cb) + 1e-6); cr *= m; cg *= m; cb *= m; }      // тінь на світлому лаку не сіра: шкіра поруч кидає на нього своє світло (справжні: +4…5.5 C* на -14 L*)
      // хром: Cs — темніший там, де на самому нігті на фото тінь
      if (me && a.metal === me) { Mi.env(u, v, d, me3); const Cs = Math.exp(clamp(0.6 * (fit[2] * U + fit[3] * V), -0.85, 0.3) * (0.5 + 0.5 * p.shadow / 0.7)), m0 = me3[0] * Em / 0.8, sk = me3[1], wm = me3[2], T3 = i => Cs * (m0 * L[i] * (1 - sk) + sk * sc.skin[i] * (0.8 + 0.5 * me3[0])); cr = T3(0) * r * (1 + 0.07 * wm); cg = T3(1) * g; cb = T3(2) * bb * (1 - 0.13 * wm); }
      else if (me) { const env = metalEnv(U, V, ks, rim, mt) * Eh, t = 0.9, sk = 0.5 * Math.exp(-((d / (0.11 * w)) ** 2)) * sst(1, 0.7, v), e3 = [0, 1, 2].map(i => env * (1 - sk) * L[i] + sk * sc.skin[i] * 0.75); cr = cr * (1 - me) + me * e3[0] * (r * t + (1 - t)); cg = cg * (1 - me) + me * e3[1] * (g * t + (1 - t)); cb = cb * (1 - me) + me * e3[2] * (bb * t + (1 - t)); }
      if (a.cov) { const cv = bil(a.cov, aw, ah, tx, ty); cr *= cv; cg *= cv; cb *= cv; cvs += cv; }
      const kk = spec * Eh * (me ? a.metal === me ? Mi.lamp : 1 - me * 0.6 : 1), fr = (1 - me) * (1 - 0.7 * ro) * (0.15 * Math.pow(Math.abs(U), 7) + 0.10 * Math.exp(-d / (0.045 * w))) * sst(1.02, 0.8, v) * gl; cr += fr * (sk0[0] - cr * 0.8); cg += fr * (sk0[1] - cg * 0.8); cb += fr * (sk0[2] - cb * 0.8); R += soft(cr + kk * Lk[0] + sp * Eh * (0.4 + 0.6 * r)); G += soft(cg + kk * Lk[1] + sp * Eh * (0.4 + 0.6 * g)); B += soft(cb + kk * Lk[2] + sp * Eh * (0.4 + 0.6 * bb));
    }
    const i2 = 1 / (ss * ss); P[0][k] = R * i2; P[1][k] = G * i2; P[2][k] = B * i2; M[k] = 1; if (CV) CV[k] = cvs * i2;
  }
  const sb = Math.sqrt(Math.max(0, ns * ns - 0.36)); for (let k = 0; k < 3; k++) P[k] = blurN(P[k], rw, rh, sb, M);
  // крізь прозорий кінчик видно саме фото: свій голий ніготь або те, що за нарощеним краєм; якщо на фото там старий лак — натуральний ніготь цієї руки
  if (CV) for (let j = 0; j < rh; j++) for (let i = 0; i < rw; i++) { const k = j * rw + i, x = x0 + i, y = y0 + j, g = y * W + x; if (!M[k] || CV[k] > 0.995 || x < 0 || y < 0 || x >= W || y >= img.height) continue; const photo = n.bare || (sc.own0 && !sc.own0[g]); for (let z = 0; z < 3; z++) P[z][k] += (photo ? LIN[src[g * 4 + z]] : base[z] * Eh) * (1 - CV[k]) * [0.93, 0.95, 0.96][z]; }
  // край: м'який, шириною як різкість фото; під ним чиста шкіра (без старого лаку), зверху тонка контактна тінь
  const se = Math.max(0.5, ns * 0.85) * 1.55, nz = noise(rw, rh, p.seed * 7 + n.finger, 0.55), lit = v => LIN[v], nl2 = noise(rw, rh, p.seed * 5 + n.finger + 3, clamp(0.0095 * w, 0.45, 0.95)), g2 = Math.min(1.6, (0.58 + 0.5 * sc.grain) * (1.0 + 1.3 * Math.pow(rng(sc.kind.seed + 5)(), 2)));
  const at = (x, y, o3) => px3(src, W, img.height, x, y, o3);
  const far = Math.max(2.0 + ns * 0.9, 0.055 * w), nl = n.nail, cw = Math.hypot(0.052 * w + 0.4, 1.4 * Math.max(0, ns - sc.sig)), gs = Math.pow(sc.sig / Math.max(ns, sc.sig), 1.5), b3 = [0, 0, 0], fo = foldShadow(n, src, W, img.height, ld), ca = (p.edge < 0.5 ? 0.05 + 1.5 * p.edge : 0.8 + 2.0 * (p.edge - 0.5)) * sst(12, 45, w);
  for (let j = 1; j < rh - 1; j++) for (let i = 1; i < rw - 1; i++) {
    const k = j * rw + i, d = D[k] + off, g4 = ((y0 + j) * W + x0 + i) * 4; if (d < -cw * 2.4 - 1) continue;
    const al = sst(-se, se, d) * M[k]; if (own[g4 >> 2] && own[g4 >> 2] !== n.idx && D[k] < 1) continue;
    let r = lit(dst[g4]), g = lit(dst[g4 + 1]), b = lit(dst[g4 + 2]);
    if (al < 0.995) {
      const gx = (D[k + 1] - D[k - 1]) / 2, gy = (D[k + rw] - D[k - rw]) / 2; uv(n, x0 + i + 0.5, y0 + j + 0.5, o);
      // старий лак навколо контуру прибираю лише там, де на руці нема жодного голого нігтя; інакше шкіру й фон не чіпаю зовсім (були сходинки в контурі пальця)
      if (d > -far && (!n.clean || sc.own0)) { const m = d + far - 0.5; at(x0 + i - gx * Math.max(0, m), y0 + j - gy * Math.max(0, m), b3); const y = lum(r, g, b), t = lum(...b3), e0 = nl[0] - b3[0], e1 = nl[1] - b3[1], e2 = nl[2] - b3[2], ee = e0 * e0 + e1 * e1 + e2 * e2, pj = ((r - b3[0]) * e0 + (g - b3[1]) * e1 + (b - b3[2]) * e2) / (ee + 1e-6), old = Math.max(sst(1.02, 1.2, y / (t + 1e-4)), sst(0.12, 0.4, pj) * sst(0.004, 0.02, ee)); const dk = clamp(y / (t + 1e-4), 0.5, 1); r = r * (1 - old) + b3[0] * old; g = g * (1 - old) + b3[1] * old; b = b * (1 - old) + b3[2] * old; if (d > 0) { r = b3[0] * dk; g = b3[1] * dk; b = b3[2] * dk; } }
      const q3 = Math.max(0, -d) / cw, ct = 1 - (1 - fo(x0 + i + 0.5, y0 + j + 0.5)) * ca * (1 - lp * (0.4 + 0.35 * Math.max(0, -(gx * ld[0] + gy * ld[1])))) * Math.exp(-q3 * q3); r *= Math.pow(ct, 0.78); g *= Math.pow(ct, 1.08); b *= Math.pow(ct, 1.12);
    }
    const N0 = (nz[k] * Math.min(1.5, sc.grain * 1.3) + nl2[k] * g2 * gs) * al * (CV ? CV[k] : 1) * (a.metal === 1 ? 0.95 : 1); dst[g4] = enc(P[0][k] * al + r * (1 - al)) + N0; dst[g4 + 1] = enc(P[1][k] * al + g * (1 - al)) + N0; dst[g4 + 2] = enc(P[2][k] * al + b * (1 - al)) + N0;
  }
  return a;
}
// Скільки ще затемнити шкіру впритул до нігтя: справжній лак дає там 0.68 (кутикула) … 0.58 (боки) яскравості шкіри поруч
function foldShadow(n, src, W, H, ld) {
  const f = new Float32Array(NP), Y = (x, y) => { const p = (clamp(Math.round(y - 0.5), 0, H - 1) * W + clamp(Math.round(x - 0.5), 0, W - 1)) * 4; return lum(LIN[src[p]], LIN[src[p + 1]], LIN[src[p + 2]]); }, o = [0, 0];
  for (let i = 0; i < NP; i++) {
    const a = n.P[(i + NP - 2) % NP], b = n.P[(i + 2) % NP], c = n.P[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; let nx = (b[1] - a[1]) / l, ny = -(b[0] - a[0]) / l; if (nx * (c[0] - n.cx) + ny * (c[1] - n.cy) < 0) { nx = -nx; ny = -ny; }
    const at = d => Y(c[0] + nx * d * n.w, c[1] + ny * d * n.w), near = Math.min(at(0.012), at(0.03), at(0.045)), ref = (at(0.13) + at(0.16) + at(0.19)) / 3; uv(n, c[0], c[1], o); const side = Math.min(1, Math.abs(o[0] * 2 - 1)), t = 0.70 - 0.08 * side * side - 0.05 * Math.max(0, -(nx * ld[0] + ny * ld[1]));
    f[i] = 1 - (1 - clamp(t / clamp(near / (ref + 1e-4), 0.3, 1.2), 0.5, 1)) * sst(0.93, 0.62, o[1]);
  }
  const [k, r] = kernel(5), g = f.map((_, i) => { let s = 0; for (let d = -r; d <= r; d++) s += f[(i + d + NP) % NP] * k[d + r]; return s; });
  return (x, y) => { let b = 1e12, j = 0; for (let i = 0; i < NP; i += 2) { const d = (n.P[i][0] - x) ** 2 + (n.P[i][1] - y) ** 2; if (d < b) { b = d; j = i; } } return g[j]; };
}
const smp3 = (a, w, h, x, y, o) => { x = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x; y = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y; const i = x | 0, j = y | 0, f = x - i, g = y - j, p = (j * w + i) * 3, q = p + w * 3; for (let k = 0; k < 3; k++) o[k] = (a[p + k] * (1 - f) + a[p + 3 + k] * f) * (1 - g) + (a[q + k] * (1 - f) + a[q + 3 + k] * f) * g; };
function metalEnv(U, V, ks, rim, m) {                           // дзеркало: велике світле вікно, темна кімната, світліша стіна; межі м'які, смуги вздовж нігтя
  const x = U + m.sh + 0.09 * Math.sin(1.8 * V + m.ph) + 0.05 * V * V, box = (a, b, e) => sst(a - e, a + e, x) * sst(b + e, b - e, x), top = sst(-1.15, -0.75, V) * sst(1.1, 0.7, V);
  return (0.07 + 0.30 * box(-0.70, -0.08, 0.26) + (1.05 * box(0.12, 0.45, 0.10) + 0.20 * box(0.0, 0.66, 0.2)) * (0.35 + 0.65 * top) + 0.24 * box(0.82, 1.1, 0.12)) * (1 - 0.3 * rim) + 1.3 * ks;
}
function noise(w, h, seed, s) { const r = rng(seed + 11), a = new Float32Array(w * h); for (let i = 0; i < a.length; i++) a[i] = (r() + r() + r() + r() - 2) * 1.73; const b = blurN(a, w, h, s); let v = 0; for (const x of b) v += x * x; v = Math.sqrt(v / b.length) || 1; for (let i = 0; i < b.length; i++) b[i] /= v; return b; }

// ---------- усе разом ----------

// чий піксель: там, де нігті торкаються, межа посередині
function claim(N, own, W, H) { for (const n of N) for (let j = 0; j < n.rh; j++) for (let i = 0; i < n.rw; i++) if (n.D[j * n.rw + i] > -1.5) { const k = (n.y0 + j) * W + n.x0 + i, m = own[k] && N.find(a => a.idx === own[k]); if (!m || m.D[(n.y0 + j - m.y0) * m.rw + n.x0 + i - m.x0] < n.D[j * n.rw + i]) own[k] = n.idx; } }
// Форма: справжній контур ∪ нарощений край (координати як у nails.js: x −0.5…0.5, y 0 кутикула … 1 довжина нігтя)
const SHAPE = { short: ['round', 0.12], square: ['square', 0.4], almond: ['almond', 0.62], coffin: ['coffin', 0.78], stiletto: ['stiletto', 0.98] };
function reshape(n, [kind, e]) {
  const T = 1 + e, R = [], bz = (a, b, c, d) => { for (let i = 0; i <= 14; i++) { const t = i / 14, u = 1 - t; R.push([0, 1].map(k => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k])); } }, qd = (a, b, c) => bz(a, [0, 1].map(k => a[k] + (b[k] - a[k]) * 2 / 3), [0, 1].map(k => c[k] + (b[k] - c[k]) * 2 / 3), c);
  R.push([0.5, 0.3], [0.5, 0.6], [0.5, 0.85]);
  if (kind === 'square') { qd([0.5, T - 0.06], [0.5, T], [0.42, T]); R.push([0.2, T], [0, T]); } else if (kind === 'almond') bz([0.5, 1], [0.5, 1 + e * 0.55], [0.16, T], [0, T]); else if (kind === 'stiletto') bz([0.5, 0.95], [0.48, 1 + e * 0.35], [0.06, T - 0.05], [0, T]);
  else if (kind === 'coffin') { R.push([0.5, 1], [0.355, 1 + e / 2]); qd([0.21, T - 0.04], [0.2, T], [0.15, T]); R.push([0, T]); } else bz([0.5, T - 0.22], [0.5, T - 0.06], [0.24, T - 0.025], [0, T - 0.025]);
  const Q = R.concat(R.slice(0, -1).reverse().map(([x, y]) => [-x, y])), q = Math.min(1, 0.92), px = ([x, y]) => { const v = Math.min(y, q), l = n.pl[0] + n.pl[1] * v, r = n.pr[0] + n.pr[1] * v, a = n.lo + y * n.L, b = l + (r - l) * (x + 0.5); return [n.cx + n.ux * a + n.vx * b, n.cy + n.uy * a + n.vy * b]; }, S = Q.map(px);
  // об'єднання двох зіркових фігур по променях від середини нігтя
  const c = px([0, 0.55]), ray = (P, dx, dy) => { let m = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length], ex = b[0] - a[0], ey = b[1] - a[1], D = dx * ey - dy * ex; if (Math.abs(D) < 1e-9) continue; const t = ((a[0] - c[0]) * ey - (a[1] - c[1]) * ex) / D, k = ((a[0] - c[0]) * dy - (a[1] - c[1]) * dx) / D; if (t > 0 && k >= 0 && k <= 1 && t > m) m = t; } return m; }, O = [];
  for (let i = 0; i < 360; i++) { const a = i / 360 * 2 * Math.PI, dx = Math.cos(a), dy = Math.sin(a), r = Math.max(ray(n.P, dx, dy), ray(S, dx, dy)); O.push([c[0] + dx * r, c[1] + dy * r]); }
  return smooth(resample(O, NP), 0.7);
}

export function paintPhoto(img, nails, man, params = {}) { return paintPrepared(preparePhoto(img, nails, params.shape), man, params); }
// Усе, що залежить лише від фото: контури, шкіра, світло, різкість. Для іншого кольору рахувати вдруге не треба
export function preparePhoto(img, nails, shape) {
  const W = img.width, H = img.height, src = img.data;
  const N = nails.map((q, i) => { const P = contour(q.poly), m = moments(P), n = { src: q, idx: i + 1, P, ...m, finger: q.finger ?? null }; if (q.ux != null && Math.hypot(q.ux, q.uy) > 0.5) { const l = Math.hypot(q.ux, q.uy), a = q.ux / l, b = q.uy / l, d = a * m.ux + b * m.uy; n.given = 1; const wm = Math.abs(d) > 0.7 ? 0.75 * clamp((m.e - 1.12) / 0.45) * Math.sign(d) : 0, X = m.ux * wm + a * (1 - Math.abs(wm)), Y = m.uy * wm + b * (1 - Math.abs(wm)), h = Math.hypot(X, Y); n.ux = X / h; n.uy = Y / h; } return n; }).filter(n => n.A > 30);
  if (!N.length) return { img, N };
  orient(N, src, W, H); const nh = hands(N); const own = new Uint8Array(W * H);
  for (const n of N) { frame(n); const g1 = wave(n.idx * 29 + 2), g2 = wave(n.idx * 31 + 4); n.P = n.P.map(([x, y], i) => { const v = n.uvPoly[i][1], a = (0.0065 * g1(i / NP * 16) + 0.0035 * g2(i / NP * 40)) * n.w * sst(0.9, 0.6, v), dx = x - n.cx, dy = y - n.cy, l = Math.hypot(dx, dy) || 1; return [x + dx / l * a, y + dy / l * a]; }); field(n, W, H); }
  claim(N, own, W, H);
  for (const n of N) read(n, src, W, H, own);
  const all = N.map(n => n.skin).filter(Boolean), skin = all.length ? [0, 1, 2].map(k => med(all.map(s => s[k]))) : [0.5, 0.33, 0.26], Ys = lum(...skin), y97 = []; for (let i = 0; i < W * H; i += 53) y97.push(lum(LIN[src[i * 4]], LIN[src[i * 4 + 1]], LIN[src[i * 4 + 2]]));
  // голі нігті при звичайному світлі — еталон яскравості; ніготь у тіні (темна й шкіра поруч) до них додаю, але еталоном він не стає
  const dd = (a, t) => { const y = lum(...a) + 1e-4, Y = lum(...t) + 1e-4; return [0, 1, 2].reduce((s, k) => s + Math.abs(a[k] / y - t[k] / Y), 0); }, main = N.filter(n => dd(n.nail, skin) < 0.7 && n.nailY > Ys * 0.6), bare = main.length ? med(main.map(n => n.nailY)) : null;
  const dim = n => n.skin && lum(...n.skin) < Ys * 0.85, like = N.filter(n => main.includes(n) || (bare && dim(n) && Math.min(dd(n.nail, n.skin), dd(n.nail, skin)) < 0.7 && n.nailY > lum(...n.skin) * 0.6));
  // голих не видно: однакові між собою нігті однієї руки (той самий лак чи тепла шкіра) теж показують, де тінь
  const nm = [0, 1, 2].map(k => med(N.map(n => n.nail[k]))), Ym = med(N.map(n => n.nailY)), same = bare || N.length < 3 ? [] : N.filter(n => dd(n.nail, nm) < 0.45 && (n.nailY > Ym * 0.6 || dim(n)) && n.nailY < Ym * 1.7);
  const lc = lightColor(skin, src, W, H, pct(y97, 0.88)), sc = { L: lc.L, ...exposure(skin, bare, pct(y97, 0.97), lc.L, lc.white), ...sharpness(N, src, W, H) };
  // те, що просвічує крізь напівпрозорий лак: натуральний ніготь цієї руки
  const bed = (bare ? [0, 1, 2].map(k => med(like.map(n => n.nail[k]))) : skin); const pinky = sst(1.12, 1.3, bed[0] / (bed[1] + 1e-4)) * sst(0.35, 0.75, lum(...bed) / Ys) * 0.6;
  for (let i = 0; i < 3; i++) bed[i] = bed[i] / sc.E * pinky + (1 - pinky) * [0.62, 0.40, 0.34][i] * sc.L[i] * (0.55 + 0.45 * sc.rho / 0.4);
  for (const n of N) { n.loc = clamp(Math.pow((n.skin ? lum(...n.skin) : Ys) / Ys, bare || same.includes(n) ? 0.25 : 0.6) * (like.includes(n) ? Math.pow(n.nailY / bare, 0.65) : same.includes(n) ? Math.pow(n.nailY / Ym, 0.65) : 1), 0.12, 1.4); n.under = bed; n.fold = 1; n.bare = like.includes(n); n.own = n.own.map((v, i) => v / (sc.E * n.loc * sc.L[i])); }
  { const x = Math.log(Math.max(1.02, skin[0] / skin[1] * sc.L[1] / sc.L[0])) / 0.66 - 1; sc.sat = clamp(1 + (x < 0 ? 0.75 : 0.25) * x, 0.5, 1.15); } sc.Ew = Math.max(1, Math.pow(Math.min(1, pct(y97, 0.97)) / sc.E, 0.28));      // бліда шкіра на фото = камера приглушує всі кольори; білий лак тягнеться до найсвітлішого на фото
  for (const n of N) { n.sig = localBlur(n, src, W, H, sc.sig, sc.grain); { const c = n.nail, a = c[0] / (c[1] + 1e-4) * sc.L[1] / sc.L[0], b = c[1] / (c[2] + 1e-4) * sc.L[2] / sc.L[1]; n.nat = n.bare || (a > 1.0 && a < 1.9 && b > 0.75 && b < 1.6 && n.nailY > 0.7 * Ys); } }
  if (N.filter(n => n.nat).length * 2 >= N.length) for (const n of N) n.nat = true; else for (const n of N) n.nat = false;      // лак буває на всій руці, а не на одному нігті
  for (const n of N) { n.str = n.nat ? streak(n) : null; n.clean = !!bare; }
  sc.skin = skin; sc.kind = lightKind(N, sc, glints(N, src, W, H, own)); if (shape && shape !== 'natural' && SHAPE[shape]) { sc.own0 = own.slice(); own.fill(0); for (const n of N) { n.P = reshape(n, SHAPE[shape]); frame(n); field(n, W, H); } claim(N, own, W, H); }
  return { img, N, sc, own, bare, wb: lc.dbg, Ys, nh };
}
// Яскравість усього фото: середня і світлі місця (90%); це те, що відбиває хром
function ambient({ width: W, height: H, data: D }) { const y = [], q = Math.max(1, Math.round(W * H / 6000)); let s = 0; for (let i = 0; i < W * H; i += q) { const v = lum(LIN[D[i * 4]], LIN[D[i * 4 + 1]], LIN[D[i * 4 + 2]]); y.push(v); s += v; } return [s / y.length, Math.max(0.02, pct(y, 0.9))]; }
export function paintPrepared(pre, man, params = {}) {
  const { img, N, sc, own, bare, wb, Ys, nh } = pre, p = { ...DEFAULTS, ...params }, W = img.width, H = img.height, out = new ImageData(new Uint8ClampedArray(img.data), W, H); if (!N.length) return { img: out, info: { nails: 0 } };
  const lt = pickLight(N, sc, p); let dx = 0, dy = 0; sc.amb = sc.amb || ambient(img);
  if (lt) for (const n of N) { const c = lt.h.nails[pickNail(lt.h, n, lt.mir)].cen, a = c[0] * (lt.mir ? -1 : 1), b = c[1] * 0.6; dx += n.vx * a + n.ux * b; dy += n.vy * a + n.uy * b; } const dl = Math.hypot(dx, dy) || 1; sc.dir = [dx / dl, dy / dl];
  for (const n of N) paintNail(n, specFor(man, n, p), img, out, own, sc, lt, p);
  return { img: out, info: { nails: N.length, loc: N.map(n => [+n.loc.toFixed(2), n.bare ? 1 : 0, +n.nailY.toFixed(3), n.skin ? +lum(...n.skin).toFixed(3) : 0, ...n.nail.map(v => +v.toFixed(3)), ...(n.skin || []).map(v => +v.toFixed(3))]), kind: sc.kind.kind, hard: +sc.kind.hard.toFixed(2), gn: +sc.kind.gn.toFixed(2), kx: sc.kind.x, hands: nh, E: +sc.E.toFixed(3), L: sc.L.map(v => +v.toFixed(2)), sig: +sc.sig.toFixed(2), sigs: N.map(n => [+(n.sig || 0).toFixed(2), +(n.sig0 || 0).toFixed(2), n.sigN, n.nat ? 1 : 0]), str: N.map(n => n.str && { U: +n.str.U.toFixed(2), V: +n.str.V.toFixed(2), tilt: +n.str.tilt.toFixed(2), wd: +n.str.wd.toFixed(2), pk: +n.str.pk.toFixed(2), c: +n.str.c.toFixed(2) }), grain: +sc.grain.toFixed(2), sat: +sc.sat.toFixed(2), Ew: +sc.Ew.toFixed(2), skin: +Ys.toFixed(3), bare: bare && +bare.toFixed(2), wb, rho: +sc.rho.toFixed(2), light: lt && [lt.h.id, lt.mir, +lt.score.toFixed(2), +lt.c.toFixed(2)], N: N.map(n => ({ x: Math.round(n.cx), y: Math.round(n.cy), w: +n.w.toFixed(1), ar: +n.ar.toFixed(2), f: n.finger, u: [+n.ux.toFixed(2), +n.uy.toFixed(2)], st: +(n.st || 0).toFixed(2), res: +n.residE.toFixed(3) })) } };
}
// що малювати на цьому пальці: base для всіх, accent для вибраних
function specFor(man, n) {
  if (man.fingers) return { ...man.common, ...(man.fingers[n.finger] || man.fingers.find(Boolean)) };
  const F = man.accents || [3]; let ac = man.accent && F.includes(n.finger); if (man.accent && n.of < 4 && !ac) ac = n.of === 1 || (n.ord === (n.of >> 1) && !F.some(f => f >= 1 && f <= n.of));
  const s = ac ? (Array.isArray(man.accent) ? man.accent[F.indexOf(n.finger) % man.accent.length] || man.accent[0] : man.accent) : man.base; return { ...man.common, ...s };
}
