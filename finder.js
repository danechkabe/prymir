// Окремий потік: знаходить нігті на фото й обводить їх. Моделі працюють по черзі; сторінка закриває потік одразу після відповіді, і вся пам'ять моделей звільняється.
import { createSegmenter, maskAt } from './seg.js';
import { nailGeometry, alignNails, orderNails } from './ref.js';
import { createEdge, rect } from './edge.js';
import { directions } from './dir.js';

const say = t => postMessage({ say: t });
// модель зберігається в браузері: другого разу інтернет не потрібен
async function model(url, label) {
  let c = null, r = null; try { c = await caches.open('prymir-1'); r = await c.match(url); } catch {}
  if (!r) { r = await fetch(url); if (!r.ok) throw new Error('Модель не завантажилась (' + r.status + ')');
    const all = +r.headers.get('content-length') || 0, rd = r.body.getReader(), P = []; let n = 0, last = -1;
    for (;;) { const { done, value } = await rd.read(); if (done) break; P.push(value); n += value.length; const p = all ? Math.min(99, Math.round(n / all * 100)) : 0; if (p >= last + 5) { last = p; say(`${label} ${all ? p + '%' : ''}`); } }
    const b = new Blob(P); try { await c?.put(url, new Response(b)); } catch {} return new Uint8Array(await b.arrayBuffer()); }
  return new Uint8Array(await r.arrayBuffer());
}
const iou = (a, b) => { const x = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), y = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])), I = x * y, U = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - I; return U > 0 ? I / U : 0; };
// контур маски одного нігтя: промені від середини до рівня 0.5
function maskPoly(g) {
  const P = [], at = (x, y) => maskAt(g.rr, g.det, x, y), st = Math.max(0.4, g.wpx / 90);
  for (let k = 0; k < 144; k++) {
    const a = k / 144 * 2 * Math.PI, dx = Math.cos(a), dy = Math.sin(a); let r = 0, miss = 0;
    for (let t = st; t < g.len * 1.3; t += st) { if (at(g.cx + dx * t, g.cy + dy * t) >= 0.5) { r = t; miss = 0; } else if (++miss * st > g.wpx * 0.06) break; }
    let lo = r, hi = r + st; for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; if (at(g.cx + dx * m, g.cy + dy * m) >= 0.5) lo = m; else hi = m; } P.push([g.cx + dx * lo, g.cy + dy * lo]);
  }
  return P;
}
const area = P => Math.abs(P.reduce((s, p, i) => { const n = P[(i + 1) % P.length]; return s + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2;

async function find(bmp) {
  const W = bmp.width, H = bmp.height, c = new OffscreenCanvas(W, H), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0); bmp.close();
  const px = x.getImageData(0, 0, W, H).data, t0 = performance.now();
  let buf = await model('models/nails_s_dyn.onnx', 'Завантажую, лише вперше…'); say('Шукаю нігті…');
  const seg = await createSegmenter(buf, 320); buf = null; const ep = seg.ep;
  const res = await seg.run(c, { x: 0, y: 0, s: Math.max(W, H) }, W, H, 640), R = [];
  const T = { пошук: Math.round(performance.now() - t0) };
  for (const d of res.dets) {      // кожен ніготь ще раз, крупним планом; без відеокарти довго, там краї уточнить модель контуру
    if (ep === 'wasm') { R.push({ res, det: d }); continue; }
    const sz = Math.max(d.box[2] - d.box[0], d.box[3] - d.box[1]) * 1.9 + 16; let best = null, bi = 0.5;
    try { const r2 = await seg.run(c, { x: (d.box[0] + d.box[2]) / 2 - sz / 2, y: (d.box[1] + d.box[3]) / 2 - sz / 2, s: sz }, W, H, 320); for (const e of r2.dets) { const v = iou(d.box, e.box); if (v > bi) { bi = v; best = { res: r2, det: e }; } } } catch {}
    R.push(best || { res, det: d });
  }
  try { await seg.release(); } catch {} T.крупно = Math.round(performance.now() - t0);
  let geo = alignNails(R.map(r => { const g = nailGeometry(r.res, r.det, px, W, H); if (g) g.rr = r.res; return g; }).filter(Boolean));
  if (geo.length >= 4) { const ar = geo.map(g => g.wpx * g.len).sort((a, b) => a - b), med = ar[ar.length >> 1]; geo = geo.filter(g => g.wpx * g.len < med * 2.2 && !(g.det.score < 0.55 && g.wpx < Math.sqrt(med) * 0.6)); }
  if (!geo.length) return { nails: [], W, H, ep };
  geo.forEach(g => { g.poly = maskPoly(g); }); say('Обводжу краї…');
  try {
    buf = await model('models/nail_edge.onnx', 'Завантажую, лише вперше…'); const E = await createEdge(buf); buf = null;
    (await E.refine(c, W, H, geo.map(g => g.poly))).forEach((r, i) => {
      if (!r || r.conf < 0.7) return; const g = geo[i], k = area(r.poly) / Math.max(1, area(g.poly)), m = r.poly.reduce((a, p) => [a[0] + p[0] / r.poly.length, a[1] + p[1] / r.poly.length], [0, 0]);
      if (k > 0.55 && k < 1.8 && Math.hypot(m[0] - g.cx, m[1] - g.cy) < g.wpx * 0.45) g.poly = r.poly; });
  } catch (e) { console.warn('edge', e); }
  T.край = Math.round(performance.now() - t0);
  // де кінчик, вирішує навчена модель; вісь самого контуру лишається, якщо вона з моделлю згодна
  try { (await directions(await model('models/nail_dir.onnx', 'Завантажую, лише вперше…'), c, geo.map(g => g.poly))).forEach((d, i) => { const g = geo[i]; g.d = [d.x, d.y, d.sure, g.ux, g.uy]; const k = g.ux * d.x + g.uy * d.y, r = rect(g.poly), w = Math.abs(k) > 0.75 ? Math.max(0, Math.min(1, (r.len / r.wid - 1.15) / 0.5)) * Math.sign(k) : 0, x = g.ux * w + d.x * (1 - Math.abs(w)), y = g.uy * w + d.y * (1 - Math.abs(w)), l = Math.hypot(x, y); g.ux = x / l; g.uy = y / l; /* короткий широкий ніготь своєї осі не має */ }); } catch (e) { console.warn('dir', e); }
  const all = geo.slice(), { list, thumb } = orderNails(geo), arr = []; if (thumb) arr.push([0, thumb]); list.forEach((g, i) => arr.push([1 + i, g])); all.filter(g => g !== thumb && !list.includes(g)).forEach((g, k) => arr.push([1 + k % 4, g]));
  return { W, H, ep, T, ms: Math.round(performance.now() - t0), nails: arr.map(([finger, g]) => ({ poly: g.poly, ux: g.ux, uy: g.uy, finger, d: g.d })) };
}
onmessage = async e => { try { postMessage({ done: await find(e.data) }); } catch (err) { postMessage({ error: String(err?.message || err) }); } };
