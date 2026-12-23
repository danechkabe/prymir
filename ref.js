// Перенесення манікюру з фото-зразка: для кожного пальця — розгорнута текстура нігтя без тіней і відблисків + його форма.
import { maskAt } from './seg.js';
import { exposure, lightColor, LIN } from './paint.js';


// c — полотно з фото; lm — HandLandmarker (IMAGE); seg — сегментатор.
// Розбір не покладається на точки руки: напрям кожного нігтя — з форми маски, кутикула — з боку шкіри.
export async function extractReference(c, lm, seg) {
  const W = c.width, H = c.height;
  const sres = await seg.run(c, { x: 0, y: 0, s: Math.max(W, H) }, W, H, 640);
  const px = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  let geo = alignNails(sres.dets.map(d => nailGeometry(sres, d, px, W, H)).filter(Boolean));
  // відкидаємо «тріски» (ніготь видно з ребра або частково): занадто вузькі відносно інших
  if (geo.length > 1) {
    const ws = geo.map(g => g.wpx).sort((a, b) => a - b), med = ws[Math.floor(ws.length / 2)];
    geo = geo.filter(g => g.wpx > med * 0.55 && g.len / g.wpx < 4.5);
  }
  (window.__refDbg = window.__refDbg || []).push({ dets: sres.dets.length, geo: geo.length });
  if (!geo.length) return { ok: false, why: 'Не знайшов нігтів на фото-зразку' };
  const { list, thumb } = orderNails(geo);
  const nails = [null, null, null, null, null], light = sampleLight(geo, px, W, H); window.__refLight = light.map(v => +v.toFixed(2));
  // чіткіша маска: кожен ніготь окремо крупним планом (на повному кадрі маска захоплює шкіру)
  const fine = async g => {
    const b = g.det.box, sz = Math.max(b[2] - b[0], b[3] - b[1]) * 1.9 + 16; let best = null, bi = 0.5;
    try { const r = await seg.run(c, { x: (b[0] + b[2]) / 2 - sz / 2, y: (b[1] + b[3]) / 2 - sz / 2, s: sz }, W, H, 320);
      for (const d of r.dets) { const e = d.box, I = Math.max(0, Math.min(b[2], e[2]) - Math.max(b[0], e[0])) * Math.max(0, Math.min(b[3], e[3]) - Math.max(b[1], e[1])), v = I / ((b[2] - b[0]) * (b[3] - b[1]) + (e[2] - e[0]) * (e[3] - e[1]) - I); if (v > bi) { bi = v; best = d; } }
      const q = best && nailGeometry(r, best, px, W, H); if (q) { if (q.ux * g.ux + q.uy * g.uy < 0) { q.ux = -q.ux; q.uy = -q.uy; [q.lo, q.hi] = [-q.hi, -q.lo]; } return buildTexture(r, q, px, W, H, light); }
    } catch (e) { console.warn('ref', e); }
    return buildTexture(sres, g, px, W, H, light);
  };
  if (thumb) nails[0] = await fine(thumb);
  for (let i = 0; i < list.length; i++) nails[1 + i] = await fine(list[i]);
  // однотонні нігті однієї руки мають один колір: беремо спільний, а не свій у кожного (блиск і тінь зсувають оцінку)
  const As = nails.filter(Boolean).map(n => n.A.map(v => Math.log(v + 0.01))), m = [0, 1, 2].map(k => mid(As.map(v => v[k])));
  for (const n of nails) if (n && n.pat < 0.08 && Math.hypot(...m.map((v, k) => Math.log(n.A[k] + 0.01) - v)) < 0.8) n.A = m.map(v => Math.exp(v) - 0.01);
  const found = nails.filter(Boolean).length;
  if (!found) return { ok: false, why: 'Не вийшло розібрати нігті на фото' };
  const fb = [[1, 2, 3], [2, 3, 0], [1, 3, 2], [2, 4, 1], [3, 2, 1]];
  const out = nails.map((n, i) => n || fb[i].map(j => nails[j]).find(Boolean) || nails.find(Boolean));
  return { ok: true, nails: out, found };
}

// Узгоджуємо напрям кутикула→кінчик: власний голос кожного нігтя + спільний напрям усіх нігтів на фото
export function alignNails(geo) {
  const flip = g => { g.ux = -g.ux; g.uy = -g.uy; const t = g.lo; g.lo = -g.hi; g.hi = -t; g.vote = -g.vote; };
  // спершу кожен ніготь за власним голосом (vote > 0 — кінчик у +u)
  for (const g of geo) if (g.vote < 0) flip(g);
  if (geo.length < 3) return geo;
  // напрям більшості (зважений впевненістю)
  for (let it = 0; it < 2; it++) {
    let mx = 0, my = 0; for (const g of geo) { const w = 0.3 + Math.abs(g.vote); mx += g.ux * w; my += g.uy * w; }
    for (const g of geo) if (g.ux * mx + g.uy * my < 0 && Math.abs(g.vote) < 1.2) flip(g);
  }
  return geo;
}

// Впорядкування нігтів по пальцях без точок руки: thumb + list (вказівний → мізинець)
export function orderNails(geo) {
  // порядок пальців: проєкція центрів на вісь поперек середнього напрямку нігтів
  let mx = 0, my = 0; for (const g of geo) { mx += g.ux; my += g.uy; }
  const ml = Math.hypot(mx, my) || 1; mx /= ml; my /= ml;
  const pxA = -my, pyA = mx;
  geo.forEach(g => { g.t = g.cx * pxA + g.cy * pyA; });
  geo.sort((p, q) => p.t - q.t);
  let list = geo.slice(0, 5), thumb = null;
  if (list.length === 5) {
    // великий палець — найширший з крайніх
    thumb = list[0].wpx > list[4].wpx ? list.shift() : list.pop();
    if (thumb === geo[0]) list.reverse();
  } else if (list.length >= 2 && list[0].wpx * list[0].len < list[list.length - 1].wpx * list[list.length - 1].len) list.reverse(); // мізинець найменший — ставимо його в кінець
  return { list, thumb };
}

// Вісь, довжина, ширина і напрям (кутикула → кінчик) однієї маски
export function nailGeometry(res, det, px, W, H) {
  const P = res.P, k = res.k, m = det.mask;
  let n = 0, sx = 0, sy = 0;
  const pts = [];
  for (let i = 0; i < P * P; i++) if (m[i] > 0.5) {
    const x = res.roi.x + (((i % P) + 0.5) * 4) / k, y = res.roi.y + ((((i / P) | 0) + 0.5) * 4) / k;
    pts.push(x, y); sx += x; sy += y; n++;
  }
  if (n < 12) return null;
  const cx = sx / n, cy = sy / n;
  let xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < pts.length; i += 2) { const dx = pts[i] - cx, dy = pts[i + 1] - cy; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
  const ang = 0.5 * Math.atan2(2 * xy, xx - yy);
  let ux = Math.cos(ang), uy = Math.sin(ang);
  let lo = 1e9, hi = -1e9, wmax = 0;
  const vx = -uy, vy = ux;
  const bins = new Map();
  for (let i = 0; i < pts.length; i += 2) {
    const dx = pts[i] - cx, dy = pts[i + 1] - cy, a = dx * ux + dy * uy, b = dx * vx + dy * vy;
    lo = Math.min(lo, a); hi = Math.max(hi, a);
    const key = Math.round(a / 3); const r = bins.get(key) || [1e9, -1e9]; r[0] = Math.min(r[0], b); r[1] = Math.max(r[1], b); bins.set(key, r);
  }
  for (const r of bins.values()) wmax = Math.max(wmax, r[1] - r[0]);
  const len = hi - lo; if (len < 6) return null;
  // який кінець — кутикула: колір за ним ближчий до шкіри з боків нігтя
  const col = (x, y) => sample(px, W, H, x, y);
  const avg = arr => arr.reduce((s, c) => [s[0] + c[0] / arr.length, s[1] + c[1] / arr.length, s[2] + c[2] / arr.length], [0, 0, 0]);
  const side = avg([-1, 1].flatMap(sg => [-0.25, 0, 0.25].map(t => col(cx + vx * sg * wmax * 0.6 + ux * t * len, cy + vy * sg * wmax * 0.6 + uy * t * len))));
  const endC = sg => { const a = sg > 0 ? hi : lo; return avg([-0.2, 0, 0.2].map(t => col(cx + ux * (a + sg * len * 0.22) + vx * t * wmax, cy + uy * (a + sg * len * 0.22) + vy * t * wmax))); };
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const ePlus = dist(endC(1), side), eMinus = dist(endC(-1), side);
  // ознака 1 — шкіра: з якого кінця колір ближчий до шкіри з боків (там кутикула)
  let vote = Math.max(-1, Math.min(1, (ePlus - eMinus) / 40)); // >0: кутикула з боку «мінус», кінчик у +u
  // ознака 2 — форма: вільний край звужується (мигдаль/стилет), біля кутикули ширше
  const wAt = t => { let best = 0; for (const [key, r] of bins) { const a = key * 3; if (Math.abs(a - t) < len * 0.1) best = Math.max(best, r[1] - r[0]); } return best; };
  const wLo = wAt(lo + len * 0.15), wHi = wAt(hi - len * 0.15);
  if (wLo + wHi > 0) vote += Math.max(-1, Math.min(1, (wLo - wHi) / (0.25 * Math.max(wLo, wHi)))) * 0.5;
  // ознака 3 — відтінок шкіри (YCrCb) за кожним кінцем: за кутикулою палець, за кінчиком — що завгодно
  const isSkin = c => { const [r, g, b] = c, cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * b, cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * b;
    return cr > 136 && cr < 178 && cb > 80 && cb < 130 && r > g && r > 35 ? 1 : 0; };
  const skinEnd = sg => { const a = sg > 0 ? hi : lo; let n = 0, k = 0;
    for (const d of [0.25, 0.45, 0.7]) for (const t of [-0.25, 0, 0.25]) { n += isSkin(col(cx + ux * (a + sg * len * d) + vx * t * wmax, cy + uy * (a + sg * len * d) + vy * t * wmax)); k++; }
    return n / k; };
  const sP = skinEnd(1), sM = skinEnd(-1);
  vote += (sM - sP) * 1.4;
  return { cx, cy, ux, uy, lo, hi, len, wpx: wmax, det, vote, dbg: [Math.round(ePlus), Math.round(eMinus), Math.round(wLo), Math.round(wHi), +ux.toFixed(2), +uy.toFixed(2)] };
}

function sample(px, W, H, x, y) {
  x = Math.max(0, Math.min(W - 1.001, x)); y = Math.max(0, Math.min(H - 1.001, y));
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, o = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const a = px[(y0 * W + x0) * 4 + k], b = px[(y0 * W + x0 + 1) * 4 + k];
    const c = px[((y0 + 1) * W + x0) * 4 + k], d = px[((y0 + 1) * W + x0 + 1) * 4 + k];
    o[k] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  }
  return o;
}
// Текстура в локальних координатах нігтя: x ∈ [-0.5,0.5] (ширина), y від кутикули до вільного краю
function buildTexture(res, g, px, W, H, light) {
  const TW = Math.max(72, Math.min(160, Math.round(g.wpx))), TH = Math.max(48, Math.min(TW * 4, Math.round(TW * (g.len + 4) / (g.wpx * 1.06))));
  const vx = -g.uy, vy = g.ux;
  const rgb = new Float32Array(TW * TH * 3), al = new Float32Array(TW * TH);
  for (let j = 0; j < TH; j++) {
    const a = g.lo - 2 + ((j + 0.5) / TH) * (g.len + 4);
    for (let i = 0; i < TW; i++) {
      const b = (((i + 0.5) / TW) - 0.5) * g.wpx * 1.06;
      const X = g.cx + g.ux * a + vx * b, Y = g.cy + g.uy * a + vy * b;
      const c = sample(px, W, H, X, Y), k = j * TW + i;
      rgb[k * 3] = c[0]; rgb[k * 3 + 1] = c[1]; rgb[k * 3 + 2] = c[2];
      const mv = maskAt(res, g.det, X, Y);
      al[k] = Math.max(0, Math.min(1, (mv - 0.35) / 0.3));
    }
  }
  const { base } = delight(rgb, al, TW, TH, light.skin);
  // для paint.js: кожен рядок розтягнуто на ширину самого нігтя, тож у гострих нігтів по боках немає ні шкіри, ні тла
  const lo = new Float32Array(TH), hi = new Float32Array(TH), at = (j, b) => { const a = g.lo + (j + 0.5) / TH * g.len; return [g.cx + g.ux * a + vx * b, g.cy + g.uy * a + vy * b]; }; let first = -1, last = -1;
  for (let j = 0; j < TH; j++) { let l = 1e9, h = -1e9; for (let b = -0.62 * g.wpx; b <= 0.62 * g.wpx; b += g.wpx / 90) if (maskAt(res, g.det, ...at(j, b)) > 0.5) { l = Math.min(l, b); h = Math.max(h, b); } if (h - l > 0.22 * g.wpx) { lo[j] = l; hi[j] = h; if (first < 0) first = j; last = j; } else lo[j] = hi[j] = NaN; }
  const rgb2 = new Float32Array(TW * TH * 3), al2 = new Float32Array(TW * TH).fill(1), lin = new Float32Array(TW * TH * 3), un = v => Math.min(0.92, v), f0 = first + 0.05 * TH, l0 = last - 0.05 * TH;
  for (let j = 0; j < TH; j++) { let y = Math.round(Math.max(f0, Math.min(l0, j))); while (y > first && isNaN(lo[y])) y--; const c = (lo[y] + hi[y]) / 2, r = (hi[y] - lo[y]) / 2 * 0.86; for (let i = 0; i < TW; i++) sample(px, W, H, ...at(y, c + ((i + 0.5) / TW * 2 - 1) * r)).forEach((v, k) => { rgb2[(j * TW + i) * 3 + k] = v; }); }
  const { A, pat } = first < 0 ? { A: base.map(toLin), pat: 0 } : delight(rgb2, al2, TW, TH, light.skin);
  for (let k = 0; k < TW * TH; k++) for (let c = 0; c < 3; c++) lin[k * 3 + c] = un(toLin(rgb2[k * 3 + c]) / light[c]);       // колір лаку без світла фото-зразка
  const cv = document.createElement('canvas'); cv.width = TW; cv.height = TH;
  const x = cv.getContext('2d'), id = x.createImageData(TW, TH);
  for (let k = 0; k < TW * TH; k++) {
    id.data[k * 4] = rgb[k * 3]; id.data[k * 4 + 1] = rgb[k * 3 + 1]; id.data[k * 4 + 2] = rgb[k * 3 + 2]; id.data[k * 4 + 3] = al[k] * 255;
  }
  x.putImageData(id, 0, 0);
  // наскільки ніготь «малюнок», а не однотонний лак: середнє відхилення від основного кольору (без 15% найяскравіших — відблиски)
  const devs = [];
  // відтінок без яскравості: (r-g, g-b) нормовані на яскравість — відблиск лаку майже не міняє його, а малюнок міняє
  const ch = (r, g, b) => { const L = (r + g + b) / 3 + 20; return [(r - g) / L, (g - b) / L, L]; };
  const cb = ch(base[0], base[1], base[2]);
  const lums = [];
  for (let k = 0; k < TW * TH; k++) if (al[k] > 0.8) {
    const c = ch(rgb[k * 3], rgb[k * 3 + 1], rgb[k * 3 + 2]);
    devs.push(100 * Math.hypot(c[0] - cb[0], c[1] - cb[1])); lums.push(c[2]);
  }
  devs.sort((a, b) => a - b);
  const pc = q => devs.length ? devs[Math.min(devs.length - 1, Math.floor(devs.length * q))] : 0;
  const dev = pc(0.5), dev2 = pc(0.75);
  return { tex: cv, dev, dev2, pat, A: A.map((v, c) => un(v / light[c])), lin: { w: TW, h: TH, rgb: lin }, ratio: (g.len + 4) / (g.wpx * 1.06), base: `rgb(${base.map(v => Math.round(v)).join(',')})` }; // довжина/ширина
}

const toLin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const toS = v => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const mid = a => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1] || 0; };

// Світло на фото-зразку (яскравість × колір) за шкірою обабіч нігтів, як у paint.js
function sampleLight(geo, px, W, H) {
  const sk = [[], [], []], Y = [];
  for (const g of geo) for (const s of [-1, 1]) for (let i = 0; i < 24; i++) { const a = (i % 6 / 5 - 0.6) * g.len * 0.7, b = s * g.wpx * (0.62 + 0.05 * (i / 6 | 0)), c = sample(px, W, H, g.cx + g.ux * a - g.uy * b, g.cy + g.uy * a + g.ux * b).map(toLin); if (c[0] > c[1] * 1.03 && c[1] > c[2] * 0.7) c.forEach((v, k) => sk[k].push(v)); }
  for (let i = 0; i < W * H; i += 53) Y.push(0.2126 * LIN[px[i * 4]] + 0.7152 * LIN[px[i * 4 + 1]] + 0.0722 * LIN[px[i * 4 + 2]]); Y.sort((a, b) => a - b);
  if (sk[0].length < 12) return Object.assign([0.9, 0.9, 0.9], { skin: null }); const skin = sk.map(mid), q = p => Y[Math.floor(Y.length * p)], l = lightColor(skin, px, W, H, q(0.88), 0.4), e = exposure(skin, null, q(0.97), l.L, l.white); return Object.assign(l.L.map(v => v * e.E), { skin });       // тло часто під іншим світлом, тому головне — шкіра
}

// Розклад зразка тим самим рівнянням, що й paint.js: піксель = s·колір + k·світло. s — плавний об'єм, k — відблиск; обидва прибираємо, лишаємо колір і малюнок
function delight(rgb, al, TW, TH, skin) {
  const n = TW * TH, P = new Float32Array(n * 3), Yl = new Float32Array(n), core0 = shrink(al, TW, TH, Math.max(2, Math.round(TW * 0.055))), core1 = shrink(al, TW, TH, Math.max(3, Math.round(TW * 0.14))), ok = k => core0[k] > 0; for (let k = 0; k < n * 3; k++) P[k] = toLin(rgb[k]); for (let k = 0; k < n; k++) Yl[k] = 0.2126 * P[k * 3] + 0.7152 * P[k * 3 + 1] + 0.0722 * P[k * 3 + 2];
  const ins = []; for (let k = 0; k < n; k++) if (ok(k)) ins.push(k); if (ins.length < 30) return { base: [200, 170, 160], A: [0.5, 0.4, 0.35], pat: 0 };
  // основний колір: найчастіший відтінок серед нетемних і неблискучих пікселів
  const by = [...ins].sort((a, b) => Yl[a] - Yl[b]), core = by.slice(by.length * 0.08 | 0, by.length * 0.62 | 0), H = new Map(), key = k => { const s = P[k * 3] + P[k * 3 + 1] + P[k * 3 + 2] + 0.02; return (P[k * 3] / s * 16 | 0) * 400 + (P[k * 3 + 1] / s * 16 | 0) * 20 + Math.min(19, Math.log2(Yl[k] + 0.004) * 1.5 + 12 | 0); };
  for (const k of core) { const h = key(k); if (!H.has(h)) H.set(h, []); H.get(h).push(k); } let A = [0, 1, 2].map(c => mid(core.map(k => P[k * 3 + c]))); const big = [...H.values()].sort((a, b) => b.length - a.length)[0]; if (big.length > core.length * 0.3) A = [0, 1, 2].map(c => mid(big.map(k => P[k * 3 + c])));
  // s, k і відстань до площини «колір–біле» для кожного пікселя
  const aa = A[0] * A[0] + A[1] * A[1] + A[2] * A[2] + 1e-6, a1 = A[0] + A[1] + A[2], det = aa * 3 - a1 * a1, gray = det < 0.02 * aa, S = new Float32Array(n), K = new Float32Array(n), E = new Float32Array(n);
  for (const k of ins) { const r = P[k * 3], g = P[k * 3 + 1], b = P[k * 3 + 2], pa = r * A[0] + g * A[1] + b * A[2], p1 = r + g + b; let s, w; if (gray) { s = Math.min(1.25, pa / aa); w = Math.max(0, (pa / aa - s) * a1 / 3); } else { s = (pa * 3 - p1 * a1) / det; w = (aa * p1 - a1 * pa) / det; if (w < 0) { w = 0; s = pa / aa; } if (s < 0.25) { s = 0.25; w = Math.max(0, (p1 - s * a1) / 3); } } S[k] = s; K[k] = w; const e = Math.hypot(r - s * A[0] - w, g - s * A[1] - w, b - s * A[2] - w); E[k] = e / (Math.hypot(r, g, b) + 0.03); }
  // об'єм: квадратична поверхня за чистими пікселями основного кольору
  const Q = ins.filter(k => E[k] < 0.1 && K[k] < 0.05 && S[k] > 0.4 && S[k] < 1.7), F = k => { const u = (k % TW + 0.5) / TW * 2 - 1, v = ((k / TW | 0) + 0.5) / TH * 2 - 1; return [1, u, v, u * u, v * v, u * v]; }; let q = [1, 0, 0, 0, 0, 0];
  if (Q.length > ins.length * 0.12) { const M = [...Array(6)].map((_, i) => { const r = new Array(7).fill(0); r[i] = (i ? 0.06 : 1e-4) * Q.length; if (!i) r[6] = 1e-4 * Q.length; return r; }); for (const k of Q) { const f = F(k); for (let i = 0; i < 6; i++) { for (let j = 0; j < 6; j++) M[i][j] += f[i] * f[j]; M[i][6] += f[i] * S[k]; } } for (let i = 0; i < 6; i++) { const d = M[i][i]; for (let j = i; j < 7; j++) M[i][j] /= d; for (let r = 0; r < 6; r++) if (r !== i) { const f = M[r][i]; for (let j = i; j < 7; j++) M[r][j] -= f * M[i][j]; } } q = M.map(r => r[6]); }
  const sf = k => { const f = F(k); let s = 0; for (let i = 0; i < 6; i++) s += f[i] * q[i]; return Math.max(0.55, Math.min(1.6, s)); };
  // яскраві плями на площині: відблиск чи білий малюнок? френч займає весь край, дрібний декор — багато плям
  const lab = new Int32Array(n), L = [null]; for (const s0 of ins) { if (lab[s0] || K[s0] < 0.05 || E[s0] > 0.16) continue; const id = L.length, st = [s0]; lab[s0] = id; let c = 0, pe = 0, x0 = TW, x1 = 0, y0 = TH, y1 = 0; while (st.length) { const k = st.pop(), x = k % TW, y = k / TW | 0; c++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); for (const m of [k - 1, k + 1, k - TW, k + TW]) if (m >= 0 && m < n && !lab[m] && ok(m) && K[m] >= 0.05 && E[m] <= 0.16) { lab[m] = id; st.push(m); } else if (m >= 0 && m < n && ok(m) && (K[m] < 0.05 || E[m] > 0.16)) pe++; } L.push({ c, line: pe * pe / (12.57 * c + 1) > 9, w: (x1 - x0 + 1) / TW, h: (y1 - y0 + 1) / TH, y1: (y1 + 1) / TH, art: false }); }
  const row = new Int32Array(TH), rs = L.map(() => null); for (const k of ins) { const y = k / TW | 0; row[y]++; if (lab[k]) (rs[lab[k]] = rs[lab[k]] || new Int32Array(TH))[y]++; }
  let last = 0; for (let y = 0; y < TH; y++) if (row[y] > 2) last = y; L.forEach((l, i) => { if (!l) return; let full = 0, end = 0; for (let y = 0; y < TH; y++) if (rs[i][y]) { if (rs[i][y] > 0.72 * row[y]) { full++; end = y; } } l.tip = full > 0.06 * TH && end > last - 0.1 * TH; });
  const spots = L.filter(l => l && l.c > 0.004 * ins.length); for (const l of spots) { const fill = l.c / (l.w * TW * l.h * TH); l.art = (l.tip && l.h < 0.65 && fill > 0.35) || (l.line && l.c > 0.03 * ins.length) || (spots.length > 6 && l.c < 0.05 * ins.length); }
  let np = 0, nc = 0; const O = new Float32Array(n * 3), W = new Float32Array(n), sr = skin && [Math.log(skin[0] / skin[1]), Math.log(skin[2] / skin[1])], isSk = k => sr && !core1[k] && Math.hypot(Math.log((P[k * 3] + 0.004) / (P[k * 3 + 1] + 0.004)) - sr[0], Math.log((P[k * 3 + 2] + 0.004) / (P[k * 3 + 1] + 0.004)) - sr[1]) < 0.3;
  for (const k of ins) { const s = sf(k), art = lab[k] && L[lab[k]].art, hot = !art && (lab[k] || Math.min(P[k * 3], P[k * 3 + 1], P[k * 3 + 2]) > 0.86), t = art ? 0 : 1 - Math.max(0, Math.min(1, (E[k] - 0.07) / 0.09)), dark = S[k] < 0.4 * s ? 1 : 0, flat = isSk(k) ? 1 : t * (1 - dark); if (core1[k]) nc++; for (let c = 0; c < 3; c++) O[k * 3 + c] = A[c] * flat + Math.min(1, P[k * 3 + c] / s) * (1 - flat); W[k] = hot && flat < 0.5 ? 0 : 1; if (flat < 0.4 && core1[k]) np++; }
  // відблиск поверх малюнка: замальовуємо сусідніми пікселями
  for (let it = 0; it < 40; it++) { let left = 0; const Z = []; for (const k of ins) { if (W[k]) continue; const s = [0, 0, 0]; let w = 0; for (const m of [k - 1, k + 1, k - TW, k + TW]) if (m >= 0 && m < n && ok(m) && W[m]) { w++; for (let c = 0; c < 3; c++) s[c] += O[m * 3 + c]; } if (w) Z.push([k, s.map(v => v / w)]); else left++; } for (const [k, v] of Z) { v.forEach((x, c) => { O[k * 3 + c] = x; }); W[k] = 1; } if (!left) break; }
  for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) rgb[k * 3 + c] = toS(ok(k) ? O[k * 3 + c] : A[c]);
  // колір за край маски, щоб при масштабуванні не було облямівки
  let set = Uint8Array.from(core0); for (let pass = 0; pass < TW * 0.5; pass++) { const ns = set.slice(); for (let y = 0; y < TH; y++) for (let x = 0; x < TW; x++) { const k = y * TW + x; if (set[k]) continue; const s = [0, 0, 0]; let w = 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Y = y + dy, m = Y * TW + X; if (X < 0 || Y < 0 || X >= TW || Y >= TH || !set[m]) continue; w++; for (let c = 0; c < 3; c++) s[c] += rgb[m * 3 + c]; } if (w) { for (let c = 0; c < 3; c++) rgb[k * 3 + c] = s[c] / w; ns[k] = 1; } } set = ns; }
  return { base: A.map(toS), A, pat: np / (nc + 1) };
}
// маска без країв: лишаються пікселі, від яких до межі не менше r
function shrink(al, w, h, r) {
  const a = Uint8Array.from(al, v => v > 0.6 ? 1 : 0), t = new Uint8Array(w * h), o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 1; for (let i = -r; i <= r && v; i++) v = x + i < 0 || x + i >= w ? 0 : a[y * w + x + i]; t[y * w + x] = v; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 1; for (let i = -r; i <= r && v; i++) v = y + i < 0 || y + i >= h ? 0 : t[(y + i) * w + x]; o[y * w + x] = v; }
  return o;
}
