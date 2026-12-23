// Сегментація нігтів (YOLOv8-seg, ONNX Runtime Web) + прив'язка масок до пальців.
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.webgpu.min.mjs';

ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;

export async function createSegmenter(url, size) {
  let session, ep = 'wasm';
  const eps = (navigator.gpu && !/[?&]nogpu/.test(location.search)) ? ['webgpu', 'wasm'] : ['wasm'];
  for (const e of eps) {
    try { session = await ort.InferenceSession.create(url, { executionProviders: [e], graphOptimizationLevel: 'all' }); ep = e; break; }
    catch (err) { console.warn('ORT EP failed', e, err); }
  }
  if (!session) throw new Error('Не вдалось запустити модель нігтів');
  const cv = typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const bufs = {};
  return {
    ep, size, release: () => session.release(),
    // roi: квадрат у пікселях джерела {x, y, s}; S — розмір входу моделі (кратний 32)
    async run(src, roi, srcW, srcH, S = size) {
      const P = S / 4;
      if (cv.width !== S) { cv.width = cv.height = S; }
      const input = bufs[S] || (bufs[S] = new Float32Array(3 * S * S));
      cx.fillStyle = 'rgb(114,114,114)'; cx.fillRect(0, 0, S, S);
      const k = S / roi.s;
      const x0 = Math.max(0, roi.x), y0 = Math.max(0, roi.y), x1 = Math.min(srcW, roi.x + roi.s), y1 = Math.min(srcH, roi.y + roi.s);
      if (x1 > x0 && y1 > y0) cx.drawImage(src, x0, y0, x1 - x0, y1 - y0, (x0 - roi.x) * k, (y0 - roi.y) * k, (x1 - x0) * k, (y1 - y0) * k);
      const d = cx.getImageData(0, 0, S, S).data, n = S * S;
      for (let i = 0; i < n; i++) { input[i] = d[i * 4] / 255; input[n + i] = d[i * 4 + 1] / 255; input[2 * n + i] = d[i * 4 + 2] / 255; }
      const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, S, S]) };
      const out = await session.run(feeds);
      const o0 = out[session.outputNames[0]], o1 = out[session.outputNames[1]];
      const N = o0.dims[2], a = o0.data, protos = o1.data;
      const cand = [];
      for (let j = 0; j < N; j++) {
        const sc = a[4 * N + j];
        if (sc < 0.3) continue;
        const bx = a[j], by = a[N + j], bw = a[2 * N + j], bh = a[3 * N + j];
        cand.push({ sc, j, box: [bx - bw / 2, by - bh / 2, bx + bw / 2, by + bh / 2] });
      }
      cand.sort((p, q) => q.sc - p.sc);
      self.__segCand = cand.length;
      const keep = [];
      for (const c of cand) {
        if (keep.length >= 12) break;
        if (keep.every(k2 => iou(k2.box, c.box) < 0.5)) keep.push(c);
      }
      const dets = keep.map(c => {
        const m = new Float32Array(P * P);
        const bx0 = Math.max(0, Math.floor(c.box[0] / 4)), by0 = Math.max(0, Math.floor(c.box[1] / 4));
        const bx1 = Math.min(P - 1, Math.ceil(c.box[2] / 4)), by1 = Math.min(P - 1, Math.ceil(c.box[3] / 4));
        const coef = new Float32Array(32);
        for (let t = 0; t < 32; t++) coef[t] = a[(5 + t) * N + c.j];
        for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
          let s = 0; const idx = y * P + x;
          for (let t = 0; t < 32; t++) s += coef[t] * protos[t * P * P + idx];
          m[idx] = 1 / (1 + Math.exp(-s));
        }
        // у координати джерела + центр мас маски
        const box = c.box.map((v, i) => (i % 2 ? roi.y : roi.x) + v / k);
        let sw = 0, sx = 0, sy = 0;
        for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) { const v = m[y * P + x]; if (v > 0.5) { sw += v; sx += x * v; sy += y * v; } }
        const ccx = sw ? roi.x + ((sx / sw + 0.5) * 4) / k : (box[0] + box[2]) / 2, ccy = sw ? roi.y + ((sy / sw + 0.5) * 4) / k : (box[1] + box[3]) / 2;
        return { score: c.sc, box, mask: m, cx: ccx, cy: ccy };
      });
      return { dets, roi, P, k };
    },
  };
}

function iou(a, b) {
  const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const I = ix * iy, U = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - I;
  return U > 0 ? I / U : 0;
}

// Значення маски детекції в точці джерела (білінійно)
export function maskAt(res, det, x, y) {
  const P = res.P, k = res.k;
  const gx = ((x - res.roi.x) * k) / 4 - 0.5, gy = ((y - res.roi.y) * k) / 4 - 0.5;
  if (gx < 0 || gy < 0 || gx >= P - 1 || gy >= P - 1) return 0;
  const x0 = gx | 0, y0 = gy | 0, fx = gx - x0, fy = gy - y0, m = det.mask, i = y0 * P + x0;
  return (m[i] * (1 - fx) + m[i + 1] * fx) * (1 - fy) + (m[i + P] * (1 - fx) + m[i + P + 1] * fx) * fy;
}

// Сітка маски в системі пальця: a — поперек (одиниці довжини фаланги), b — вздовж до кінчика (0 = кінчик пальця)
export const GRID = { a0: -0.9, a1: 0.9, b0: -1.4, b1: 1.9, W: 48, H: 104 };
// щільніша сітка для фото (немає обмеження реального часу)
export const GRID_HI = { a0: -0.9, a1: 0.9, b0: -1.4, b1: 1.9, W: 144, H: 264 };

// Для кожного пальця шукаємо свою маску й переводимо її в локальну сітку пальця.
// frames: [{i, T:{x,y}, ux, uy, seg}] — для видимих пальців
export function assignMasks(res, frames, eligible = null) {
  // глобальне жадібне зіставлення пар (палець, маска) за найкращою оцінкою
  const pairs = [];
  frames.forEach((f, fi) => {
    if (eligible && !eligible[fi]) return;
    res.dets.forEach((d, di) => {
      let v = 0;
      for (const t of [0.05, -0.15, -0.35]) v = Math.max(v, maskAt(res, d, f.T.x + f.ux * f.seg * t, f.T.y + f.uy * f.seg * t));
      const ex = f.T.x - f.ux * f.seg * 0.2, ey = f.T.y - f.uy * f.seg * 0.2;
      v += Math.max(0, 1 - Math.hypot(d.cx - ex, d.cy - ey) / (0.9 * f.seg)) * 0.8;
      if (v > 0.35) pairs.push({ fi, di, v });
    });
  });
  pairs.sort((p, q) => q.v - p.v);
  const fdet = frames.map(() => null), usedD = new Set();
  for (const p of pairs) if (!fdet[p.fi] && !usedD.has(p.di)) { fdet[p.fi] = res.dets[p.di]; usedD.add(p.di); }
  const order = frames.map((f, fi) => ({ f, det: fdet[fi] }));
  const outm = [];
  for (const { f, det } of order) outm.push(det ? gridForDet(res, det, f) : null);
  return outm;
}

// Маска однієї детекції в сітці пальця f
export function gridForDet(res, det, f, G = GRID) {
  const { a0, a1, b0, b1, W, H } = G, px = -f.uy, py = f.ux;
  const g = new Float32Array(W * H);
  for (let j = 0; j < H; j++) {
    const b = b0 + ((j + 0.5) / H) * (b1 - b0);
    for (let i = 0; i < W; i++) {
      const aa = a0 + ((i + 0.5) / W) * (a1 - a0);
      g[j * W + i] = maskAt(res, det, f.T.x + (f.ux * b + px * aa) * f.seg, f.T.y + (f.uy * b + py * aa) * f.seg);
    }
  }
  return keepConnected(g, W, H);
}

// Лишаємо тільки найбільшу зв'язну область (сусідній ніготь у ту ж сітку не потрапить)
function keepConnected(g, W, H) {
  const lab = new Int32Array(W * H).fill(-1); let bestL = -1, bestN = 0, L = 0;
  for (let s = 0; s < W * H; s++) {
    if (g[s] < 0.5 || lab[s] >= 0) continue;
    const st = [s]; lab[s] = L; let n = 0;
    while (st.length) {
      const c = st.pop(); n++; const x = c % W, y = (c / W) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const q = Y * W + X; if (g[q] >= 0.5 && lab[q] < 0) { lab[q] = L; st.push(q); }
      }
    }
    if (n > bestN) { bestN = n; bestL = L; } L++;
  }
  if (bestN < 6) return null;
  // м'який край: значення біля краю лишаємо, якщо сусідять з головною областю
  const out = new Float32Array(W * H);
  for (let s = 0; s < W * H; s++) {
    if (lab[s] === bestL) { out[s] = g[s]; continue; }
    if (g[s] >= 0.5) continue;
    const x = s % W, y = (s / W) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      if (lab[Y * W + X] === bestL) { out[s] = g[s]; break; }
    }
  }
  return out;
}

// Геометрія нігтя з маски (в одиницях фаланги): кутикула bmin, вільний край bmax, центр aC, ширина w
export function maskStats(g, G = GRID) {
  const { a0, a1, b0, b1, W, H } = G;
  let bmin = 1e9, bmax = -1e9, rows = [];
  for (let j = 0; j < H; j++) {
    let n = 0, sa = 0;
    for (let i = 0; i < W; i++) if (g[j * W + i] >= 0.5) { n++; sa += i; }
    if (n) { const b = b0 + ((j + 0.5) / H) * (b1 - b0); bmin = Math.min(bmin, b); bmax = Math.max(bmax, b); rows.push({ b, n, c: sa / n }); }
  }
  if (!rows.length) return null;
  const da = (a1 - a0) / W;
  const len = bmax - bmin;
  // ширина: максимум у нижніх 70% (без звуження кінчика)
  const lower = rows.filter(r => r.b <= bmin + len * 0.7);
  const w = Math.max(...lower.map(r => r.n)) * da;
  const mid = lower.length ? lower : rows;
  const aC = a0 + (mid.reduce((s, r) => s + r.c, 0) / mid.length + 0.5) * da;
  const area = rows.reduce((s, r) => s + r.n, 0) * da * ((b1 - b0) / H);
  return { bmin, bmax, aC, w, area };
}
