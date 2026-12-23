// Примір, проста сторінка: одне фото, шість манікюрів. Важке вантажиться лише після вибору фото.
const $ = s => document.querySelector(s), q = new URLSearchParams(location.search), KEY = 'prymir-busy';
const LOOKS = [['natural', 'Природна', '#b0101c'], ['short', 'Коротка', '#0f5a49'], ['square', 'Квадрат', '#e9b824'], ['almond', 'Мигдаль', '#141214'], ['coffin', 'Балерина', '#6b3fa3'], ['stiletto', 'Стилет', '#e8601a']];
const ICON = { natural: 'M5 40V16C5 7 10 4 15 4s10 3 10 12v24z', short: 'M5 40V17C5 11 8 9 15 9s10 2 10 8v23z', square: 'M5 40V5q0-2 2-2h16q2 0 2 2v35z', almond: 'M5 40V20C5 10 11 2 15 2s10 8 10 18v20z', coffin: 'M5 40V20L10 3h10l5 17v20z', stiletto: 'M5 40V24L15 0l10 24v16z' };
let look = 0, ready = false, job = 0, painter = null, finder = null, shown = null, ask = 0;

// позначка «працюю»: якщо телефон закрив сторінку посеред роботи, наступного разу те саме фото відкриється в легшому режимі
const busy = { get: () => { try { return +localStorage.getItem(KEY) || 0; } catch { return 0; } }, set: n => { try { n ? localStorage.setItem(KEY, n) : localStorage.removeItem(KEY); } catch {} } };
const db = () => new Promise((ok, no) => { const r = indexedDB.open('prymir', 1); r.onupgradeneeded = () => r.result.createObjectStore('p'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const keep = async f => { try { const d = await db(), t = d.transaction('p', 'readwrite'); f ? t.objectStore('p').put(f, 'photo') : t.objectStore('p').delete('photo'); await new Promise(r => { t.oncomplete = t.onerror = r; }); d.close(); } catch {} };
const kept = async () => { try { const d = await db(), r = d.transaction('p').objectStore('p').get('photo'); return await new Promise(ok => { r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); }); } catch { return null; } };

const say = t => { $('#say').textContent = t || ''; $('#say').hidden = !t; };
const show = blob => { const u = URL.createObjectURL(blob), i = $('#pic'); i.src = u; i.hidden = false; $('#empty').hidden = true; if (shown) { const o = shown; setTimeout(() => URL.revokeObjectURL(o), 1000); } shown = u; };

async function open(file, light = 0) {
  const me = ++job; ready = false; finder?.terminate(); painter?.terminate(); painter = null; buttons();
  try {
    say('Відкриваю фото…'); const im = new Image(), u = URL.createObjectURL(file); im.src = u; await im.decode();
    const k = Math.min(1, (light ? 1000 : 1400) / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, c.width, c.height); im.src = ''; URL.revokeObjectURL(u);
    const small = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95)); if (me !== job) return; show(small);
    await keep(small); busy.set(light + 1);
    const img = x.getImageData(0, 0, c.width, c.height), bmp = await createImageBitmap(c); c.width = c.height = 0;
    finder = new Worker('finder.js' + (light || q.has('nogpu') ? '?nogpu' : ''), { type: 'module' });
    const r = await new Promise((ok, no) => { finder.onmessage = e => { const m = e.data; if (m.say) say(m.say); else m.done ? ok(m.done) : no(new Error(m.error)); }; finder.onerror = e => no(new Error(e.message || 'потік не запустився')); finder.postMessage(bmp, [bmp]); });
    finder.terminate(); finder = null; if (me !== job) return; window.__found = r;
    if (!r.nails.length) { busy.set(0); say('Не бачу нігтів. Спробуйте фото тильного боку руки'); return; }
    painter = new Worker('painter.js', { type: 'module' }); painter.postMessage({ photo: { img, nails: r.nails } }, [img.data.buffer]); ready = true; buttons(); await paint(); busy.set(0); keep(null);
  } catch (e) { if (me !== job) return; busy.set(0); console.error(e); say('Не вийшло: ' + (e.message || e)); window.__err = String(e); }
}
function paint() {
  const id = ++ask, [shape, , color] = LOOKS[look]; say('Фарбую…');
  return new Promise((ok, no) => { painter.onmessage = e => { const m = e.data; if (m.id !== ask) return; if (m.error) return no(new Error(m.error)); show(m.blob); say(''); window.__done = m.id; ok(); }; painter.onerror = e => no(new Error(e.message)); painter.postMessage({ id, shape, color }); });
}
function buttons() { document.querySelectorAll('.look').forEach((b, i) => { b.setAttribute('aria-pressed', i === look); b.disabled = !ready; }); }
LOOKS.forEach(([id, name, color], i) => { const b = document.createElement('button'); b.className = 'look'; b.innerHTML = `<svg viewBox="0 0 30 42" aria-hidden="true"><path d="${ICON[id]}" fill="${color}"/></svg><span>${name}</span>`; b.onclick = () => { look = i; buttons(); paint().catch(e => say('Не вийшло: ' + e.message)); }; $('#looks').append(b); });
buttons();
$('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) open(f); };
(async () => { const n = busy.get(); if (!n) return; if (n > 1) { busy.set(0); keep(null); return say('Телефону бракує пам\'яті. Закрийте інші вкладки й спробуйте ще раз'); } const f = await kept(); f ? open(f, 1) : busy.set(0); })();
window.__open = open;
