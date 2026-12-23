// Куди дивиться кінчик нігтя: маленька модель models/nail_dir.onnx (ml/train_dir.py). Кроп 96x96 (RGB + контур), чотири повороти, середнє.
import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.webgpu.min.mjs';
import { rect } from './edge.js';
const S = 96, T = 4;
export async function directions(buf, src, polys) {
  const s = await ort.InferenceSession.create(buf, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }), n2 = S * S, cv = typeof document === 'undefined' ? new OffscreenCanvas(S, S) : Object.assign(document.createElement('canvas'), { width: S, height: S }), x = cv.getContext('2d', { willReadFrequently: true }), out = [];
  for (const P of polys) {
    const r = rect(P), k = S / (3 * Math.max(r.len, r.wid)), X = new Float32Array(T * 4 * n2); x.imageSmoothingQuality = 'high';
    for (let t = 0; t < T; t++) {
      const a = t * 2 * Math.PI / T, c = Math.cos(a), d = Math.sin(a), place = () => x.setTransform(k * c, k * d, -k * d, k * c, S / 2 - k * (c * r.cx - d * r.cy), S / 2 - k * (d * r.cx + c * r.cy)), o = t * 4 * n2;
      x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = 'rgb(114,114,114)'; x.fillRect(0, 0, S, S); place(); x.drawImage(src, 0, 0); let p = x.getImageData(0, 0, S, S).data; for (let i = 0; i < n2; i++) for (let z = 0; z < 3; z++) X[o + z * n2 + i] = p[i * 4 + z] / 255;
      x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#000'; x.fillRect(0, 0, S, S); place(); x.fillStyle = '#fff'; x.beginPath(); P.forEach((q, i) => i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1])); x.fill(); p = x.getImageData(0, 0, S, S).data; for (let i = 0; i < n2; i++) X[o + 3 * n2 + i] = p[i * 4] / 255;
    }
    const R = (await s.run({ x: new ort.Tensor('float32', X, [T, 4, S, S]) })).d.data; let u = 0, v = 0;
    for (let t = 0; t < T; t++) { const a = t * 2 * Math.PI / T, c = Math.cos(a), d = Math.sin(a), l = Math.hypot(R[t * 2], R[t * 2 + 1]) || 1, p = R[t * 2] / l, q = R[t * 2 + 1] / l; u += (c * p + d * q) / T; v += (-d * p + c * q) / T; }      // повернути відповідь назад
    const l = Math.hypot(u, v) || 1; out.push({ x: u / l, y: v / l, sure: l });
  }
  try { await s.release(); } catch {} return out;
}
