/* Brauzer ko'prigi: window.Native ning Safari/Chrome uchun varianti. Hamma ma'lumot shu telefondagi IndexedDB da turadi. */
'use strict';
(function () {
  const cache = new Map(), wavs = new Map();   // app.js javobni darhol kutadi, shuning uchun ro'yxat xotirada ham turadi
  let db = null, ctx = null, stream = null, node = null, src = null, asking = false, lastPdf = null, ready = false;

  const store = (mode, f) => new Promise((ok, no) => {
    if (!db) return no(new Error('db'));
    const t = db.transaction(['json', 'wav'], mode), r = f(t);
    t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error);
  });
  const failed = () => alert("Yozuv telefonga saqlanmadi. Telefonda joy borligini tekshiring va xulosani PDF qilib saqlab qo'ying.");
  const open = () => new Promise((ok, no) => {
    const q = indexedDB.open('drezoza', 1);
    q.onupgradeneeded = () => { q.result.createObjectStore('json'); q.result.createObjectStore('wav'); };
    q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error);
  });
  const bytes = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  const getWav = async id => wavs.get(id) || await store('readonly', t => t.objectStore('wav').get(id));

  // app.js saqlangan ovozni rec/<id>.wav manzilidan so'raydi
  const net = window.fetch.bind(window);
  window.fetch = async (u, o) => {
    const m = /^rec\/(\d+)\.wav$/.exec(String(u)); if (!m) return net(u, o);
    return new Response(await getWav(m[1]) || new Uint8Array(0));
  };

  /* --- mikrofon --- */
  const WORKLET = `registerProcessor('mic', class extends AudioWorkletProcessor {
    constructor() { super(); this.d = sampleRate === 48000 ? 3 : 1; this.out = []; this.n = Math.round(sampleRate / this.d / 10);
      const T = 63, h = []; let s = 0; for (let i = 0; i < T; i++) { const k = i - 31, w = .54 - .46 * Math.cos(2 * Math.PI * i / 62), c = 7000 / 48000; h[i] = w * (k ? Math.sin(2 * Math.PI * c * k) / (Math.PI * k) : 2 * c); s += h[i]; }
      this.h = h.map(v => v / s); this.buf = new Float32Array(T); this.p = 0; this.k = 0; }
    process(inp) { const x = inp[0][0]; if (!x) return true;
      for (let i = 0; i < x.length; i++) { let v = x[i];
        if (this.d > 1) { this.buf[this.p] = v; this.p = (this.p + 1) % 63; if (++this.k < this.d) continue; this.k = 0; v = 0; for (let j = 0; j < 63; j++) v += this.h[j] * this.buf[(this.p + j) % 63]; }
        this.out.push(v); if (this.out.length === this.n) { const b = new Int16Array(this.n); for (let j = 0; j < this.n; j++) b[j] = Math.max(-32768, Math.min(32767, Math.round(this.out[j] * 32768))); this.port.postMessage(b.buffer, [b.buffer]); this.out = []; } }
      return true; } });`;
  const release = () => {
    if (node) { node.port.onmessage = null; node.disconnect(); node = null; }
    if (src) { src.disconnect(); src = null; }
    if (stream) { stream.getTracks().forEach(t => { t.onended = null; t.stop(); }); stream = null; }
    if (ctx) { ctx.close().catch(() => {}); ctx = null; }
    ready = false;
  };
  const lost = why => { if (!stream) return; release(); if (window.onMicStopped) onMicStopped(why); };
  async function prepare() {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      stream = s; await ctx.resume();
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
      s.getTracks()[0].onended = () => lost('error');
      src = ctx.createMediaStreamSource(s); node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 1 });
      const mute = ctx.createGain(); mute.gain.value = 0;   // ovoz karnayga chiqmaydi, lekin zanjir ishlab turadi
      src.connect(node); node.connect(mute); mute.connect(ctx.destination);
      node.port.onmessage = e => { if (!window.onPcm) return; const u = new Uint8Array(e.data); let b = ''; for (let i = 0; i < u.length; i++) b += String.fromCharCode(u[i]); onPcm(btoa(b)); };
      ready = true; asking = false; onMicPermission(true);
    } catch (e) {
      release(); asking = false;
      if (e && e.name === 'NotAllowedError') onMicPermission(false); else { ready = 'error'; onMicPermission(true); }
    }
  }
  function start() {
    if (ready === 'error') { ready = false; return 'error'; }
    if (ready) return 'ok';
    if (asking) return 'ask';
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C || !navigator.mediaDevices || !window.AudioWorkletNode) return 'error';
    try { ctx = new C(); ctx.resume().catch(() => {}); } catch (e) { return 'error'; }   // iPhone'da tugma bosilgan paytda ochilishi shart
    asking = true; prepare(); return 'ask';
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden && ready) lost('pause'); });

  /* --- PDF: A4 sahifa rasm qilib chiziladi (Report.swift bilan bir xil joylashuv) --- */
  function pages(o) {
    const K = 2.5, W = 595, H = 842, L = 56, R = 539, BOTTOM = 700, out = [];
    const INK = '#13263b', SOFT = '#5b7085', TEAL = '#00778c', GREEN = '#1b7a55', RED = '#b3213c', LINE = '#cbd8e0';
    const st = (px, color, bold, serif) => ({ px, color, font: `${bold ? 'bold ' : ''}${px}px ${serif ? 'Georgia,serif' : '-apple-system,system-ui,Helvetica,Arial,sans-serif'}` });
    let g, y;
    const line = (s, x, base, f, align) => { g.font = f.font; g.fillStyle = f.color; g.textAlign = align || 'left'; g.fillText(s, x, base); };
    const lay = (s, f, w) => {
      g.font = f.font; const rows = [];
      for (const part of String(s).split('\n')) {
        let row = '';
        for (let word of part.split(' ')) {
          if (row && g.measureText(row + ' ' + word).width > w) { rows.push(row); row = ''; }
          while (g.measureText(word).width > w && word.length > 1) { let n = word.length - 1; while (n > 1 && g.measureText(word.slice(0, n)).width > w) n--; rows.push(word.slice(0, n)); word = word.slice(n); }
          row = row ? row + ' ' + word : word;
        }
        rows.push(row);
      }
      return { rows, f, h: rows.length * f.px * 1.4 };
    };
    const draw = (b, x, top) => b.rows.forEach((r, i) => line(r, x, top + i * b.f.px * 1.4 + b.f.px * 1.02, b.f));
    const seg = (a, b, at, c) => { g.strokeStyle = c; g.lineWidth = .8; g.beginPath(); g.moveTo(a, at); g.lineTo(b, at); g.stroke(); };
    const page = () => {
      const c = document.createElement('canvas'); c.width = Math.round(W * K); c.height = Math.round(H * K); out.push(c);
      g = c.getContext('2d'); g.scale(K, K); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = TEAL; g.fillRect(0, 0, W, 10);
      line("Dr. E'zoza", L, 48, st(13, TEAL, 1)); line(o.date, R, 48, st(10.5, SOFT), 'right');
      draw(lay("Ilova yordamida, nafas yozuvi va kiritilgan shikoyatlar asosida tuzilgan dastlabki xulosa. Shifokor ko'rigi va imzosisiz tibbiy hujjat hisoblanmaydi.", st(8.5, SOFT), R - L), L, 798); y = 78;
    };
    const room = n => { if (y + n > BOTTOM) page(); };
    const para = (s, f, after) => { const b = lay(s, f, R - L); room(b.h); draw(b, L, y); y += b.h + after; };
    const field = (n, v) => { line(n, L, y + 13, st(11, SOFT)); const b = lay(v, st(13, INK, 1), R - L - 120); draw(b, L + 120, y); y += b.h + 7; };
    page(); para('Dastlabki tashxis xulosasi', st(26, INK, 1, 1), 16); seg(L, R, y, LINE); y += 14;
    field('Bemorning F.I.Sh.', o.name); field("Tug'ilgan sana", o.birth); y += 5; seg(L, R, y, LINE); y += 22;
    if (o.urgent) para((o.emergency ? 'Shoshilinch tibbiy yordam kerak: ' : "Shu kunning o'zida shifokor ko'rigi kerak: ") + o.urgent + '.', st(12, RED, 1), 16);
    const pad = 20, w = R - L - 2 * pad, dx = lay(o.dx, st(20, o.healthy ? GREEN : TEAL, 1, 1), w);
    const note = lay((o.basis ? 'Asos: ' + o.basis + '. ' : '') + o.note + (o.others ? '\nIstisno qilish kerak: ' + o.others + '.' : ''), st(11, INK), w), h = 38 + dx.h + 10 + note.h + 14;
    room(h); g.fillStyle = o.healthy ? '#e9f5ef' : '#e8f4f6'; g.beginPath(); const x0 = L, x1 = R, r = 12;
    g.moveTo(x0 + r, y); g.arcTo(x1, y, x1, y + h, r); g.arcTo(x1, y + h, x0, y + h, r); g.arcTo(x0, y + h, x0, y, r); g.arcTo(x0, y, x1, y, r); g.fill();
    line('Taxminiy tashxis:', L + pad, y + 28, st(11, SOFT)); draw(dx, L + pad, y + 38); draw(note, L + pad, y + 48 + dx.h); y += h + 24;
    room(60); para("Qo'shimcha ko'rik uchun tavsiyalar:", st(13, INK, 1), 8);
    const many = o.tests.length > 1;
    o.tests.forEach((t, i) => { const b = lay(t, st(12, INK, i === 0 && many), R - L - 24); room(b.h); if (many) line(i + 1 + '.', L, y + 12.2, st(12, TEAL, 1)); draw(b, many ? L + 24 : L, y); y += b.h + 6; });
    if (o.refer) para('Murojaat: ' + o.refer + '.', st(11, SOFT), 14); else y += 6;
    para('Nafas yozuvi. ' + o.sound, st(10.5, SOFT), 0);
    line('Shifokor', L, 748, st(10.5, SOFT)); seg(L + 52, L + 290, 750, SOFT); line('F.I.Sh., imzo', L + 52, 763, st(8.5, SOFT));
    g.setLineDash([3, 3]); g.strokeStyle = SOFT; g.beginPath(); g.arc(R - 42, 742, 40, 0, 2 * Math.PI); g.stroke(); line('Muhr', R - 42, 746, st(10.5, SOFT), 'center');
    return out;
  }
  function pdf(canvases) {
    const enc = s => Uint8Array.from(s, c => c.charCodeAt(0)), parts = [], off = []; let len = 0;
    const put = u => { u = typeof u === 'string' ? enc(u) : u; parts.push(u); len += u.length; };
    const obj = (n, f) => { off[n] = len; put(n + ' 0 obj\n'); f(); put('\nendobj\n'); };
    const stream = (dict, u) => { put(`<<${dict}/Length ${u.length}>>\nstream\n`); put(u); put('\nendstream'); };
    put('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    const kids = canvases.map((_, i) => 4 + 3 * i);
    obj(1, () => put('<</Type/Catalog/Pages 2 0 R>>')); obj(2, () => put(`<</Type/Pages/Count ${kids.length}/Kids[${kids.map(k => k + ' 0 R').join(' ')}]>>`));
    obj(3, () => put("<</Title(Dastlabki tashxis xulosasi)/Creator(Dr. E'zoza)>>"));
    canvases.forEach((c, i) => {
      const k = kids[i];
      obj(k, () => put(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</I ${k + 1} 0 R>>>>/Contents ${k + 2} 0 R>>`));
      obj(k + 1, () => stream(`/Type/XObject/Subtype/Image/Width ${c.width}/Height ${c.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode`, bytes(c.toDataURL('image/jpeg', .9).split(',')[1])));
      obj(k + 2, () => stream('', enc('q 595 0 0 842 0 0 cm /I Do Q')));
    });
    const x = len, n = off.length; put(`xref\n0 ${n}\n0000000000 65535 f \n` + off.slice(1).map(v => String(v).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<</Size ${n}/Root 1 0 R/Info 3 0 R>>\nstartxref\n${x}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  /* --- yuborish yoki saqlash --- */
  async function give(blob, name, done) {
    const f = new File([blob], name, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f] }); return done('ok'); }
      catch (e) { if (e.name === 'AbortError') return done('cancel'); }
    }
    try { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); done('ok'); } catch (e) { done('error'); }
  }

  window.Native = {
    start, stop: release, sampleRate: () => ctx ? (ctx.sampleRate === 48000 ? 16000 : ctx.sampleRate) : 16000,
    list: () => '[' + [...cache.values()].join(',') + ']',
    save(id, json) { cache.set(id, json); store('readwrite', t => { t.objectStore('json').put(json, id); }).catch(failed); return true; },
    saveAudio(id, b64) { const u = bytes(b64); wavs.clear(); wavs.set(id, u); store('readwrite', t => { t.objectStore('wav').put(u, id); }).catch(failed); return true; },
    remove(id) { cache.delete(id); wavs.delete(id); store('readwrite', t => { t.objectStore('json').delete(id); t.objectStore('wav').delete(id); }).catch(() => alert("Yozuv o'chirilmadi. Ilovani yopib, qayta urinib ko'ring.")); return true; },
    savePdf(json, name) { try { lastPdf = pdf(pages(JSON.parse(json))); give(lastPdf, name, s => onPdf(s)); } catch (e) { onPdf('error'); } },
    saveWav(id, name) { getWav(id).then(u => u ? give(new Blob([u], { type: 'audio/wav' }), name, s => onWav(s)) : onWav('error')).catch(() => onWav('error')); },
    openPdf() { if (!lastPdf) return false; const u = URL.createObjectURL(lastPdf); if (!window.open(u, '_blank')) location.href = u; return true; }
  };

  // Yozuvlar o'qilgach ilova ishga tushadi
  (async () => {
    try {
      db = await open();
      await new Promise((ok, no) => { const q = db.transaction('json').objectStore('json').openCursor(); q.onsuccess = () => { const c = q.result; if (!c) return ok(); cache.set(c.key, c.value); c.continue(); }; q.onerror = () => no(q.error); });
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    } catch (e) { db = null; }
    const s = document.createElement('script'); s.src = 'app.js'; document.body.append(s);
    if (!db) alert("Bu brauzer yozuvlarni saqlay olmaydi. Havolani Safari'da, maxfiy bo'lmagan oynada oching.");
  })();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  // O'rnatish yo'riqnomasi: bosh ekrandan ochilganda ko'rinmaydi
  const box = document.getElementById('install'), ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  if (!(navigator.standalone || matchMedia('(display-mode: standalone)').matches)) box.hidden = !ios;
})();
