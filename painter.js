// Окремий потік малювання: екран не завмирає, поки лягає лак.
import { loadLight, preparePhoto, paintPrepared } from './paint.js';
let photo = null, pre = null, shape = null;
onmessage = async e => {
  const m = e.data; if (m.photo) { photo = m.photo; pre = null; return; }
  try {
    await loadLight(); if (!pre || shape !== m.shape) { pre = null; pre = preparePhoto(photo.img, photo.nails, m.shape); shape = m.shape; }
    const { img, info } = paintPrepared(pre, { common: {}, base: { art: 'plain', color: m.color } }, { seed: 1 }), c = new OffscreenCanvas(img.width, img.height); c.getContext('2d').putImageData(img, 0, 0);
    postMessage({ id: m.id, blob: await c.convertToBlob({ type: 'image/jpeg', quality: 0.93 }), nails: info.nails });
  } catch (err) { postMessage({ id: m.id, error: String(err?.message || err) }); }
};
