// Точний контур нігтя: квадрат навколо ОДНОГО нігтя -> маска 192x192 -> гладкий багатокутник у пікселях фото.
// Модель models/nail_edge.onnx (ml/train_contour.py). Числа S і FIELD мають збігатися з навчанням.
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.webgpu.min.mjs';
const S = 192, FIELD = 2.2;

export async function createEdge(url = 'models/nail_edge.onnx') {
  let s = null, ep = 'wasm';
  for (const e of navigator.gpu && !/[?&]nogpu/.test(location.search) ? ['webgpu', 'wasm'] : ['wasm']) {
    try { s = await ort.InferenceSession.create(url, { executionProviders: [e], graphOptimizationLevel: 'all' }); ep = e; break; } catch (err) { console.warn('edge', e, err); }
  }
  if (!s) throw new Error('Модель контуру не запустилась');
  const cv = typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas'); cv.width = cv.height = S; const cx = cv.getContext('2d', { willReadFrequently: true });

  // nails: [{cx, cy, len, wid, ux, uy}] у пікселях src; ux, uy — довга вісь. Повертає [{poly:[[x,y]…], mask, x0, y0, side, conf}|null]
  async function run(src, W, H, nails, tta = true) {
    const V = tta ? 4 : 1, out = [];
    for (let i = 0; i < nails.length; i++) {
      const n = nails[i], side = FIELD * Math.max(n.len, n.wid), x0 = n.cx - side / 2, y0 = n.cy - side / 2, k = S / side;
      const rgb = crop(cx, src, W, H, x0, y0, side), pr = prompt(n.len * k, n.wid * k, n.ux, n.uy);
      const X = new Float32Array(V * 4 * S * S), n2 = S * S;
      for (let v = 0; v < V; v++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const j = (v & 2 ? S - 1 - y : y) * S + (v & 1 ? S - 1 - x : x), o = v * 4 * n2 + y * S + x;
        X[o] = rgb[j * 4]; X[o + n2] = rgb[j * 4 + 1]; X[o + 2 * n2] = rgb[j * 4 + 2]; X[o + 3 * n2] = pr[j];
      }
      const r = (await s.run({ x: new ort.Tensor('float32', X, [V, 4, S, S]) })).mask.data, m = new Float32Array(n2);
      for (let v = 0; v < V; v++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) m[(v & 2 ? S - 1 - y : y) * S + (v & 1 ? S - 1 - x : x)] += r[v * n2 + y * S + x] / V;
      const c = outline(m); if (!c) { out.push(null); continue; }
      let e = 0, q = 0; for (let j = 0; j < n2; j++) if (m[j] > .5) { e += m[j]; q++; }
      out.push({ poly: c.map(([x, y]) => [x0 + (x + .5) / k, y0 + (y + .5) / k]), mask: m, x0, y0, side, conf: q ? e / q : 0 });
    }
    return out;
  }
  // Уточнити приблизні контури (з маски сегментації): два кроки, другий бере рамку з першого. Так само, як ml/tools/retrace.py
  async function refine(src, W, H, polys, steps = 2, tta = ep === 'webgpu') {          // без відеокарти один погляд замість чотирьох: удвічі гірше не стає, а швидше вчетверо
    let box = polys.map(rect), res = polys.map(() => null);
    for (let t = 0; t < steps; t++) { const r = await run(src, W, H, box, tta); r.forEach((v, i) => { if (v) { res[i] = v; box[i] = rect(v.poly); } else if (!t) res[i] = null; }); }
    return res;
  }
  return { run, refine, ep, S, FIELD, release: () => s.release() };
}

// Найменший прямокутник навколо контуру: центр, довга й коротка сторони, напрям довгої (як cv2.minAreaRect у навчанні)
export function rect(P) {
  let b = null;
  const at = a => { const c = Math.cos(a), s = Math.sin(a); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const [x, y] of P) { const u = x * c + y * s, v = y * c - x * s; if (u < x0) x0 = u; if (u > x1) x1 = u; if (v < y0) y0 = v; if (v > y1) y1 = v; }
    const w = x1 - x0, h = y1 - y0; if (!b || w * h < b.A) { const u = (x0 + x1) / 2, v = (y0 + y1) / 2; b = { A: w * h, a, cx: u * c - v * s, cy: u * s + v * c, len: Math.max(w, h), wid: Math.min(w, h), ux: w >= h ? c : -s, uy: w >= h ? s : c }; } };
  for (let i = 0; i < 45; i++) at(i * Math.PI / 90); for (let i = -9, a = b.a; i <= 9; i++) at(a + i * Math.PI / 900);
  return b;
}

function crop(cx, src, W, H, x0, y0, side) {
  cx.fillStyle = 'rgb(114,114,114)'; cx.fillRect(0, 0, S, S); cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high';
  const a = Math.max(0, x0), b = Math.max(0, y0), c = Math.min(W, x0 + side), d = Math.min(H, y0 + side), k = S / side;
  if (c > a && d > b) cx.drawImage(src, a, b, c - a, d - b, (a - x0) * k, (b - y0) * k, (c - a) * k, (d - b) * k);
  return cx.getImageData(0, 0, S, S).data;
}

// М'який овал розміру нігтя (0…255), як prompt() у навчанні
function prompt(l, w, ux, uy) {
  const o = new Float32Array(S * S), a = Math.max(1, l / 2), b = Math.max(1, w / 2);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const dx = x - S / 2, dy = y - S / 2, u = dx * ux + dy * uy, v = -dx * uy + dy * ux; o[y * S + x] = (u / a) ** 2 + (v / b) ** 2 <= 1 ? 255 : 0; }
  const t = new Float32Array(S * S), R = 4, cl = v => Math.max(0, Math.min(S - 1, v));
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let q = 0; for (let i = -R; i <= R; i++) q += o[y * S + cl(x + i)]; t[y * S + x] = q / 9; }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let q = 0; for (let i = -R; i <= R; i++) q += t[cl(y + i) * S + x]; o[y * S + x] = q / 9; }
  return o;
}

// Межа 0.5 з точністю до частки пікселя (marching squares); беремо найбільший контур і злегка вирівнюємо
export function outline(m, n = S, lv = .5) {
  const g = (x, y) => x < 0 || y < 0 || x >= n || y >= n ? 0 : m[y * n + x], seg = new Map(), key = (x, y, h) => (y + 1) * (n + 2) * 2 + (x + 1) * 2 + h;
  const pt = new Map(), P = (x, y, h) => { const k = key(x, y, h); if (!pt.has(k)) { const a = g(x, y), b = h ? g(x, y + 1) : g(x + 1, y), t = (lv - a) / (b - a || 1e-9); pt.set(k, h ? [x, y + t] : [x + t, y]); } return k; };
  const link = (a, b) => { (seg.get(a) || seg.set(a, []).get(a)).push(b); };
  for (let y = -1; y < n; y++) for (let x = -1; x < n; x++) {
    const c = (g(x, y) > lv) | (g(x + 1, y) > lv) << 1 | (g(x + 1, y + 1) > lv) << 2 | (g(x, y + 1) > lv) << 3; if (!c || c === 15) continue;
    const T = () => P(x, y, 0), R = () => P(x + 1, y, 1), B = () => P(x, y + 1, 0), L = () => P(x, y, 1);
    switch (c) { case 1: link(L(), T()); break; case 2: link(T(), R()); break; case 3: link(L(), R()); break; case 4: link(R(), B()); break; case 5: link(L(), T()); link(R(), B()); break;
      case 6: link(T(), B()); break; case 7: link(L(), B()); break; case 8: link(B(), L()); break; case 9: link(B(), T()); break; case 10: link(T(), R()); link(B(), L()); break;
      case 11: link(B(), R()); break; case 12: link(R(), L()); break; case 13: link(R(), T()); break; case 14: link(T(), L()); break; }
  }
  let best = null, ba = 0;
  while (seg.size) {
    const st = seg.keys().next().value, c = []; let k = st;
    while (seg.has(k)) { const v = seg.get(k), nx = v.pop(); if (!v.length) seg.delete(k); c.push(pt.get(k)); k = nx; if (k === st) break; }
    let a = 0; for (let i = 0; i < c.length; i++) { const p = c[i], q = c[(i + 1) % c.length]; a += p[0] * q[1] - q[0] * p[1]; } a = Math.abs(a) / 2; if (a > ba) { ba = a; best = c; }
  }
  if (!best || ba < 30) return null;
  for (let t = 0; t < 2; t++) best = best.map((p, i) => { const a = best[(i + best.length - 1) % best.length], b = best[(i + 1) % best.length]; return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4]; });
  return best.filter((_, i) => i % 2 === 0);
}
