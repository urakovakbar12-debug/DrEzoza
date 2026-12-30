'use strict';
const $ = id => document.getElementById(id), N = window.Native;   // Native: iOS ko'prigi (web.js)
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const two = n => String(n).padStart(2, '0');
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
const dateText = d => `${d.getFullYear()}-yil ${d.getDate()}-${MONTHS[d.getMonth()]}`;
const birthText = p => `${p.y}-yil ${p.d}-${MONTHS[p.m - 1]}`;
const fio = p => [p.last, p.first, p.mid].filter(Boolean).join(' ');

const Q = [
  ['cough', "Yo'tal bormi?", [['none', "Yo'q"], ['dry', "Quruq yo'tal"], ['wet', "Balg'amli yo'tal"]]],
  ['dysp', 'Nafas qisadimi?', [['none', "Yo'q"], ['exertion', "Zo'riqishda (yurganda, zinada)"], ['rest', 'Dam olganda ham']]],
  ['smoke', 'Chekish', [['no', 'Chekmaydi va chekmagan'], ['yes', "Chekadi yoki ko'p yil chekkan"]]],
  ['dur', 'Belgilar qachondan beri?', [['lt1', '1 haftadan kam'], ['1to3', '1-3 hafta'], ['gt3', "3 haftadan ko'p yoki tez-tez qaytalanadi"]]]
];
const C = [['fever', 'Isitma (38 darajadan yuqori)'], ['wheeze', 'Nafas olganda xirillash yoki hushtak'], ['episodic', 'Xurujsimon: tunda, sovuqda, chang yoki allergendan kuchayadi'],
  ['throat', "Tomoq og'rig'i, burun bitishi yoki tumov"], ['pain', "Nafas olganda yoki yo'talganda ko'krak og'rig'i"], ['blood', "Balg'amda qon"], ['blue', "Lab yoki barmoqlar ko'karishi"]];
const radios = ([k, t, o]) => `<fieldset id="q-${k}"><legend>${t}</legend>${o.map(([v, l]) => `<label><input type="radio" name="${k}" value="${v}"><span>${l}</span></label>`).join('')}</fieldset>`;
$('form').innerHTML = radios(Q[0]) + radios(Q[1]) +
  `<fieldset><legend>Boshqa belgilar (borini belgilang)</legend>${C.map(([k, l]) => `<label><input type="checkbox" name="${k}"><span>${l}</span></label>`).join('')}</fieldset>` + radios(Q[3]) + radios(Q[2]);
$('pat').elements.m.innerHTML += MONTHS.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');

/* --- holat --- */
let current = 'home', prev = 'home', recording = false, chunks = [], count = 0, fs = 16000, levels = [];
let exam = null, fresh = false;   // exam: { id, date, patient, answers, sound, hasAudio }; fresh: hozir o'tkazilayotgan tekshiruv
let records = [];
const STEP = { home: 'Bemorlar', pat: '1/4. Bemor', rec: '2/4. Nafasni yozish', snd: '3/4. Ovoz natijasi', q: 'Shikoyatlar', res: '4/4. Xulosa', about: 'Ilova haqida' };
function show(s) {
  if (s !== current) stopPlay();
  for (const k in STEP) $('s-' + k).hidden = k !== s;
  $('stepname').textContent = s === 'res' && !fresh ? 'Saqlangan xulosa' : STEP[s];
  $('about').hidden = s === 'about' || recording; $('back').hidden = s === 'home' || s === 'about' || recording;
  current = s; scrollTo(0, 0);
  if (s === 'rec') { tick(); draw(); }
  if (s === 'home') home();
  if (s === 'snd') { $('snd').innerHTML = soundHtml(true); mountPlayer('snd'); }
  if (player) paint();
}
function ask(text, yes) {
  $('asktext').textContent = text; $('ask').hidden = false; $('askno').focus();
  $('askyes').onclick = () => { $('ask').hidden = true; yes(); };
}
$('askno').onclick = () => { $('ask').hidden = true; };

/* --- ro'yxat --- */
function load() { try { records = JSON.parse(N.list()).sort((a, b) => b.id - a.id); } catch (e) { records = []; } }
const result = e => { const a = e.answers && Object.assign({}, e.answers, { sound: DSP.voice(e.sound) === 'wheeze' }), r = a ? DSP.evaluate(a) : { urgent: [], items: [] }; return Object.assign(DSP.conclude(a, r, e.sound), { r }); };
const verdict = r => result(r).title;
function home() {
  const q = $('find').value.trim().toLowerCase(), l = records.filter(r => fio(r.patient).toLowerCase().includes(q));
  $('find').hidden = records.length < 5; $('wipe').hidden = records.length < 2;
  $('list').innerHTML = l.map(r => `<button class="row" data-id="${r.id}"><b>${esc(fio(r.patient))}</b><span class="c">${esc(verdict(r))}</span><span>${dateText(new Date(r.id))}, ${two(new Date(r.id).getHours())}:${two(new Date(r.id).getMinutes())}</span></button>`).join('') ||
    `<p class="empty">${records.length ? 'Bunday bemor topilmadi.' : "Hali yozuv yo'q. Tekshiruv tugagach, xulosa va ovoz yozuvi shu yerda saqlanadi."}</p>`;
}
$('find').oninput = home;
$('list').onclick = e => { const b = e.target.closest('.row'); if (b) openRecord(+b.dataset.id); };
$('wipe').onclick = () => ask(`Barcha ${records.length} ta yozuv o'chiriladi. Ularni qaytarib bo'lmaydi.`, () => { records.forEach(r => N.remove(String(r.id))); load(); home(); });
function openRecord(id) { exam = records.find(r => r.id === id); fresh = false; render(); show('res'); }

/* --- bemor --- */
function newExam(p) {
  exam = { id: 0, patient: p || null, answers: null, sound: null, pcm: null, first: null }; fresh = true;
  $('form').reset(); syncDur(); resetRec(); msg('');
  const f = $('pat'); f.reset(); $('patmsg').hidden = true;
  if (p) for (const k of ['last', 'first', 'mid', 'd', 'm', 'y']) f.elements[k].value = p[k];
  ageText(); show('pat');
}
function ageOf(p, at) {
  let a = at.getFullYear() - p.y; if (at.getMonth() + 1 < p.m || (at.getMonth() + 1 === p.m && at.getDate() < p.d)) a--; return a;
}
function readPatient() {
  const f = $('pat').elements, t = k => f[k].value.trim().replace(/\s+/g, ' '), p = { last: t('last'), first: t('first'), mid: t('mid'), d: +f.d.value, m: +f.m.value, y: +f.y.value };
  const dt = new Date(p.y, p.m - 1, p.d);
  p.ok = p.y >= 1900 && dt.getFullYear() === p.y && dt.getMonth() === p.m - 1 && dt.getDate() === p.d && dt <= new Date();
  return p;
}
function ageText() { const p = readPatient(); $('agetext').textContent = p.ok ? `Yoshi: ${ageOf(p, new Date())}` : ''; }
$('pat').oninput = ageText;
$('pat').onsubmit = $('form').onsubmit = e => e.preventDefault();
$('topat').onclick = () => {
  const p = readPatient(), e = [];
  if (!p.last) e.push('familiyani yozing'); if (!p.first) e.push('ismni yozing'); if (!p.ok) e.push("tug'ilgan sanani to'g'ri kiriting (masalan, 5 mart 1980)");
  $('patmsg').hidden = !e.length;
  if (e.length) { const t = e.join(', '); $('patmsg').textContent = t[0].toUpperCase() + t.slice(1) + '.'; return; }
  delete p.ok; exam.patient = p; document.activeElement.blur(); show(exam.sound ? 'snd' : 'rec');
};

/* --- yozish --- */
function msg(html, cls) { const m = $('recmsg'); m.hidden = !html; m.className = 'note ' + (cls || ''); m.innerHTML = html || ''; }
function resetRec() { chunks = []; count = 0; levels = []; if (exam) { exam.sound = null; exam.pcm = null; exam.audioSaved = false; } dropPlayer(); tick(); draw(); }
function tick() {
  const s = Math.floor(count / fs);
  $('timer').textContent = two(s / 60 | 0) + ':' + two(s % 60);
  $('tbar').style.width = Math.min(100, s / 30 * 100) + '%';
  $('tsub').textContent = !recording ? '30 soniya yozish tavsiya etiladi' : s < DSP.MIN_SEC ? `Yana kamida ${DSP.MIN_SEC - s} soniya` : s < 30 ? 'Yetarli, 30 soniyagacha davom eting' : 'Tayyor, yakunlashingiz mumkin';
}
function ctxOf(c, h) { const d = devicePixelRatio || 1, w = c.clientWidth; c.width = w * d; c.height = h * d; const g = c.getContext('2d'); g.scale(d, d); return [g, w]; }
function draw() {
  if (!$('wave').clientWidth) return;
  const h = 130, [g, w] = ctxOf($('wave'), h), a = levels.slice(-Math.floor(w / 5)), mx = Math.max(1e-5, ...a);
  if (!a.length) { g.fillStyle = '#24476d'; g.fillRect(12, h / 2 - 1, w - 24, 2); return; }
  g.fillStyle = '#00e5ff'; a.forEach((v, i) => { const b = Math.max(2, v / mx * (h - 24)); g.fillRect(i * 5 + 1, (h - b) / 2, 3, b); });
}
function setRec(on) {
  recording = on; $('rec').textContent = on ? 'Yakunlash' : 'Yozishni boshlash'; $('rec').classList.toggle('stop', on);
  $('skip').hidden = on; $('about').hidden = on; $('back').hidden = on; tick();
}
function begin() {
  msg(''); const st = N ? N.start() : 'error';
  if (st === 'ok') { resetRec(); fs = N.sampleRate(); setRec(true); }
  else if (st === 'ask') msg("Mikrofonga ruxsat bering. Usiz nafasni yozib bo'lmaydi.");
  else msg("Mikrofon ochilmadi. Qo'ng'iroq yoki boshqa yozuv dasturi ishlayotgan bo'lsa, yoping va qayta urinib ko'ring.", 'bad');
}
window.onMicPermission = ok => {
  if (ok) return begin();
  msg("Mikrofonga ruxsat berilmadi. Ilovani yopib qayta oching va ruxsat bering. Yordam bermasa: Sozlamalar, Safari, Mikrofon.", 'bad');
};
function decode(s) {
  const n = s.length >> 1, f = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = s.charCodeAt(2 * i) | s.charCodeAt(2 * i + 1) << 8; if (v > 32767) v -= 65536; f[i] = v / 32768; }
  return f;
}
window.onPcm = b64 => {
  if (!recording) return;
  const f = decode(atob(b64)); let sum = 0; for (const v of f) sum += v * v;
  chunks.push(f); count += f.length; levels.push(Math.sqrt(sum / f.length)); draw(); tick();
  if (count / fs >= DSP.MAX_SEC) finish();
};
window.onMicStopped = why => {
  if (!recording) return;
  setRec(false); resetRec();
  msg(why === 'pause' ? "Ilovadan chiqilgani uchun yozuv to'xtadi. Qaytadan yozing." : "Mikrofon to'xtab qoldi. Qaytadan yozib ko'ring.", 'warn');
};
function finish() {
  N.stop(); const secs = count / fs; setRec(false);
  if (secs < DSP.MIN_SEC) { resetRec(); return msg(`Yozuv ${Math.floor(secs)} soniya bo'ldi. Kamida ${DSP.MIN_SEC} soniya kerak, qaytadan yozing.`, 'warn'); }
  const x = new Float32Array(count); let p = 0; for (const c of chunks) { x.set(c, p); p += c.length; } chunks = [];
  $('rec').disabled = true; $('skip').hidden = true; $('rec').textContent = 'Hisoblanmoqda...';
  setTimeout(() => {
    try {
      const o = DSP.analyze(x, fs), e = o.env || [], k = 240, m = e.length ? [...e].sort((a, b) => a - b)[Math.floor(e.length * 0.98)] || 1 : 1;
      // saqlash uchun faqat kerakli, kichik qismi
      exam.sound = { quality: o.quality, duration: o.duration, snr: o.snr, hum: !!o.hum, voice: !!o.voice, clipped: !!o.clipped, wheeze: o.wheeze, model: 'icbhi-1', score: o.wheezeScore === undefined ? null : +o.wheezeScore.toFixed(2),
        breath: { rate: o.breath.rate, both: !!o.breath.both, times: o.breath.rate ? o.breath.times : [] },
        shape: e.length ? Array.from({ length: k }, (_, i) => { let v = 0; for (let j = Math.floor(i * e.length / k); j < Math.max(Math.floor(i * e.length / k) + 1, (i + 1) * e.length / k); j++) v = Math.max(v, e[j] || 0); return +Math.min(1, v / m).toFixed(3); }) : [] };
      exam.pcm = x; exam.rate = fs;
      if (exam.first) {   // ikkinchi yozuv: hushtak faqat ikkalasida ham aniq bo'lsa tasdiqlanadi
        const f = exam.first, n = exam.sound; n.second = true; n.firstScore = f.score;
        if (n.wheeze === 'found' && f.wheeze === 'found') n.confirmed = true;
        else if (n.wheeze === 'found' || (n.wheeze === 'notfound' && f.wheeze === 'found')) n.wheeze = 'maybe';
      }
    } finally { $('rec').disabled = false; setRec(false); }
    show('snd');
  }, 30);
}
function wavHeader(b, n, r) {
  const s = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, r, true); b.setUint32(28, r * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); s(36, 'data'); b.setUint32(40, n * 2, true);
}
function wav(x, r, g) {
  const b = new DataView(new ArrayBuffer(44 + x.length * 2)); wavHeader(b, x.length, r);
  for (let i = 0; i < x.length; i++) b.setInt16(44 + 2 * i, Math.max(-32768, Math.min(32767, Math.round(x[i] * g * 32768))), true);
  return b.buffer;
}
function b64(buf) { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }

/* --- pleyer --- */
let player = null;
const ICON = { play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z"/></svg>', pause: '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="5" height="16" rx="1.5"/><rect x="14" y="4" width="5" height="16" rx="1.5"/></svg>' };
const playerHtml = () => `<div class="player"><canvas aria-hidden="true"></canvas><div class="bar"><button class="pp" aria-label="Eshitish">${ICON.play}</button><div class="meta"><div class="t">0:00 / ${mmss(exam.sound.duration)}</div><span>${exam.sound.breath.times.length ? 'Nuqtalar: topilgan nafas tovushlari' : 'Nafas yozuvi'}</span></div></div></div>`;
const mmss = s => `${s / 60 | 0}:${two(Math.floor(s % 60))}`;
function stopPlay() { if (player && player.audio) player.audio.pause(); }
function dropPlayer() { if (!player) return; stopPlay(); player = null; }
function mountPlayer(host) {
  dropPlayer(); const el = $(host).querySelector('.player'); if (!el) return;
  const s = exam.sound, me = player = { el, s, audio: null, pos: 0, exam };
  const pp = el.querySelector('.pp'), cv = el.querySelector('canvas');
  const ready = async () => {
    if (me.audio) return me.audio;
    let x = me.exam.pcm, r = me.exam.rate;
    if (!x) { const b = await (await fetch(`rec/${me.exam.id}.wav`)).arrayBuffer(); if (b.byteLength < 50) throw 0; const d = new DataView(b), n = (b.byteLength - 44) >> 1; r = d.getUint32(24, true); x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = d.getInt16(44 + 2 * i, true) / 32768; }
    let m = 0; for (const v of x) if (Math.abs(v) > m) m = Math.abs(v);
    const a = new Audio('data:audio/wav;base64,' + b64(wav(x, r, Math.min(200, m ? 0.8 / m : 1))));   // faqat eshitish uchun balandlashtiriladi
    me.audio = a; a.onended = () => { me.pos = 0; a.currentTime = 0; sync(); }; a.onplay = a.onpause = sync; return a;
  };
  const sync = () => { const on = me.audio && !me.audio.paused; pp.innerHTML = on ? ICON.pause : ICON.play; pp.setAttribute('aria-label', on ? "To'xtatib turish" : 'Eshitish'); if (on) loop(); else paint(); };
  const loop = () => { if (player !== me || me.audio.paused) return; me.pos = me.audio.currentTime / s.duration; paint(); requestAnimationFrame(loop); };
  pp.onclick = async () => { try { const a = await ready(); if (a.paused) { a.currentTime = me.pos * s.duration; await a.play(); } else a.pause(); } catch (e) { el.querySelector('.meta span').textContent = "Yozuvni ochib bo'lmadi"; } };
  cv.onclick = async e => { const b = cv.getBoundingClientRect(); me.pos = Math.max(0, Math.min(0.999, (e.clientX - b.left) / b.width)); try { (await ready()).currentTime = me.pos * s.duration; } catch (x) {} paint(); };
}
function paint() {
  if (!player || !player.el.querySelector('canvas').clientWidth) return;
  const { s, pos } = player, H = 96, [g, w] = ctxOf(player.el.querySelector('canvas'), H), n = Math.floor(w / 5), base = H - 4, top = 16;
  for (let i = 0; i < n; i++) {
    const v = s.shape.length ? s.shape[Math.floor(i / n * s.shape.length)] : 0, h = Math.max(3, Math.sqrt(v) * (base - top));
    g.fillStyle = i / n < pos ? '#00e5ff' : '#2f5f85'; g.fillRect(i * 5 + 1, base - h, 3, h);
  }
  const off = Math.min(0.5, s.duration);   // tahlil yozuvning birinchi yarim soniyasini tashlab yuboradi
  g.fillStyle = '#ffc04d'; for (const t of s.breath.times) { const f = t / (s.duration - off), v = s.shape[Math.min(s.shape.length - 1, Math.floor(f * s.shape.length))] || 0; g.beginPath(); g.arc(f * w, base - Math.sqrt(v) * (base - top) - 8, 3, 0, 7); g.fill(); }
  player.el.querySelector('.t').textContent = `${mmss(pos * s.duration)} / ${mmss(s.duration)}`;
}

/* --- ovoz natijasi --- */
function why(o) {
  if (o.quality === 'silent') return "Mikrofondan tovush kelmadi. Mikrofon yopilgan yoki telefonda o'chirilgan bo'lishi mumkin.";
  if (o.voice) return 'Yozuvda gapirish yoki ovoz bor, shuning uchun nafas baholanmadi.';
  if (o.clipped) return "Nafas mikrofonga to'g'ridan-to'g'ri urilgan. Telefonni sal yonroqda ushlang.";
  if (o.quality === 'bad') return 'Nafas tovushi fon shovqinidan ajralmadi. Telefonni yaqinroq tuting yoki tinchroq xonada yozing.';
  if (!o.breath.rate) return "Nafas tovushlari sanash uchun yetarli chiqmadi. Og'iz orqali, sal eshitilarli nafas oling.";
  if (o.hum) return "Fonda bir xil g'uvillash bor (ventilyator yoki texnika). Uni o'chirib yozsangiz, natija ishonchliroq bo'ladi.";
  return '';
}
function rateText(o) {
  const b = o.breath, r = b.rate; if (!r) return "aniqlab bo'lmadi";
  return b.both ? `daqiqasiga ${Math.round(r / 2)}-${Math.round(r)}` : `taxminan ${Math.round(r)}`;
}
const wheezeText = o => o.wheeze === 'found' ? (o.confirmed ? 'tasdiqlandi' : 'tasdiqlanmagan') : WH[o.wheeze];
const WH = { found: 'eshitildi', notfound: 'topilmadi', maybe: 'noaniq', unknown: "baholab bo'lmadi" }, QL = { good: 'yaxshi', mid: "o'rtacha", bad: 'past', silent: "tovush yo'q", short: 'qisqa' };
function soundHtml(first) {
  const o = exam.sound, w = why(o), b = o.breath, v = DSP.voice(o); let h = '';
  if (first) {
    const again = !o.second && (v === 'maybe'), T = {
      normal: ['healthy', "Nafas tovushi me'yorda", "Hushtak topilmadi."], wheeze: ['sound', 'Hushtak tasdiqlandi', "Ikkala yozuvda ham eshitildi."],
      maybe: again ? ['retry', 'Yana bir yozuv kerak', "Shubhali tovush bor, lekin bitta yozuv yetarli emas. U nafas yo'lidan emas, burun yoki atrofdan ham kelishi mumkin."] : ['healthy', 'Hushtak tasdiqlanmadi', "Ikki yozuv bir-birini tasdiqlamadi, shuning uchun kasallik belgisi hisoblanmaydi."],
      none: ['retry', 'Ovoz baholanmadi', 'Bu kasallik belgisi emas. Qayta yozib ko\'ring.'] }[v];
    h += `<div class="dx ${T[0]}"><small>Ovoz natijasi</small><h2>${T[1]}</h2><p>${T[2]}</p></div>`;
    $('confirm').hidden = !again && v !== 'none'; $('confirm').textContent = v === 'none' ? 'Qayta yozish' : 'Tasdiqlash uchun yana yozish';
    $('finish').className = again || v === 'none' ? 'link' : 'primary'; $('rerec').hidden = v === 'none';
  }
  h += playerHtml();
  if (w) h += `<div class="note warn">${w}</div>`;
  h += `<dl><div><dt>Nafas tezligi</dt><dd>${rateText(o)}</dd></div><div><dt>Hushtaksimon tovush</dt><dd>${wheezeText(o)}</dd></div><div><dt>Yozuv sifati</dt><dd>${QL[o.quality]}</dd></div></dl>`;
  if (b.rate) h += "<p class='small'>Kattalarda dam olganda odatda daqiqasiga 12-20 marta, bolalarda ko'proq." + (b.both ? " Kirish va chiqishni ishonchli ajratib bo'lmadi, shuning uchun oraliq ko'rsatildi." : '') + " Aniq bilish uchun ko'krak 1 daqiqada necha marta ko'tarilishini sanang." + '</p>';
  if (!first && o.wheeze === 'found' && !o.confirmed) h += '<p class="small">Hushtakka o\'xshash tovush faqat bir yozuvda topilgan, shuning uchun hisobga olinmadi.</p>';
  if (o.wheeze === 'notfound') h += "<p class='small'>Ilova sust hushtakni eshitmay qolishi mumkin.</p>";
  if (o.snr !== undefined) h += `<p class="small">Texnik: ${Math.round(o.duration)} s, signal/shovqin ${Math.round(o.snr)} dB${o.score != null ? `, hushtak bali ${o.score.toFixed(2)}${o.firstScore != null ? ` (birinchi yozuvda ${o.firstScore.toFixed(2)})` : ''}, chegara ${WHEEZE_MODEL.thr.toFixed(2)}` : ''}.</p>`;
  return h;
}

/* --- belgilar --- */
function anySymptom() { const f = new FormData($('form')); return (f.get('cough') || 'none') !== 'none' || (f.get('dysp') || 'none') !== 'none' || C.some(c => f.has(c[0])); }
function syncDur() { $('q-dur').hidden = !anySymptom(); }
$('form').onchange = () => { syncDur(); $('qmsg').hidden = true; };
function fillForm() {   // saqlangan javoblarni formaga qaytarish
  const f = $('form'), a = exam.answers; f.reset();
  if (a) { Q.forEach(q => { const r = f.querySelector(`[name=${q[0]}][value="${a[q[0]]}"]`); if (r) r.checked = true; }); C.forEach(c => { f.elements[c[0]].checked = !!a[c[0]]; }); }
  syncDur(); $('qmsg').hidden = true;
}
function evaluate() {
  const fd = new FormData($('form')), a = {}, need = Q.filter(q => q[0] !== 'dur' || anySymptom()), miss = need.filter(q => !fd.get(q[0]));
  $('qmsg').hidden = !miss.length;
  if (miss.length) { $('qmsg').textContent = 'Javob berilmagan: ' + miss.map(q => q[1].replace('?', '')).join(', ') + '.'; return; }
  Q.forEach(q => a[q[0]] = fd.get(q[0])); C.forEach(c => a[c[0]] = fd.has(c[0]));
  if (!anySymptom()) a.dur = 'none';
  const y = ageOf(exam.patient, exam.id ? new Date(exam.id) : new Date()); a.age = y < 18 ? 'child' : y < 40 ? 'adult' : '40';
  exam.answers = a; conclude();
}
function conclude() {
  const saved = save(); render(); if (!saved) pdfMsg("Yozuv saqlanmadi. Telefonda joy borligini tekshiring.", 'bad'); show('res');
}
function save() {
  const first = !exam.id; if (first) exam.id = Date.now();
  const { id, patient, answers, sound } = exam; let ok = false;
  try {
    ok = N.save(String(id), JSON.stringify({ v: 1, id, patient, answers, sound }));
    if (ok && exam.pcm && !exam.audioSaved) ok = exam.audioSaved = N.saveAudio(String(id), b64(wav(exam.pcm, exam.rate, 1)));
  } catch (e) { ok = false; }
  load(); return ok;
}

/* --- xulosa --- */
function report() {
  const c = result(exam), r = c.r, d = new Date(exam.id), p = exam.patient;
  return { r, c, d, p, age: ageOf(p, d) };
}
function render() {
  const { r, c, d, p, age } = report(); let h = `<div class="who"><b>${esc(fio(p))}</b><span>${birthText(p)}, ${age} yosh. Tekshiruv: ${dateText(d)}</span></div>`;
  if (r.urgent.length) h += `<div class="urgent"><h2>${r.emergency ? 'Hozir tibbiy yordam kerak' : 'Bugunoq shifokorga boring'}</h2><p>Sabab: ${r.urgent.join('; ')}.</p>` +
    (r.emergency ? '' : "<p>Nafas keskin qiyinlashsa yoki lablar ko'karsa, 103 ga qo'ng'iroq qiling.</p>") + '<a href="tel:103">103 ga qo\'ng\'iroq qilish</a></div><br>';
  h += `<div class="dx ${c.status}"><small>Taxminiy tashxis</small><h2>${c.title}</h2>`;
  if (c.basis.length) h += `<p>${c.level === 'high' ? "Shikoyatlar mos" : 'Shikoyatlar qisman mos'}: ${c.basis.join(', ')}.</p>`;
  h += `<p>${c.note}</p>`;
  if (c.others.length) h += `<p>Shularni ham istisno qilish kerak: ${c.others.join('; ')}.</p>`;
  h += `</div><h2>${/healthy|mild|retry/.test(c.status) ? 'Tavsiya' : "Qo'shimcha ko'rik uchun tavsiyalar"}</h2><ol class="tests">${c.tests.map(t => `<li>${t}</li>`).join('')}</ol>`;
  if (c.refer) h += `<p class="small">Murojaat: ${c.refer}.</p>`;
  $('out').innerHTML = h;
  h = '<h2>Nafas yozuvi</h2>' + (exam.sound ? soundHtml(false) : '<p>Yozuv qilinmagan.</p>');
  h += "<p class='small'>Bu dastlabki xulosa." + (exam.answers ? '' : " U faqat ovozga asoslangan, shikoyatlar so'ralmagan.") + " Yakuniy tashxisni shifokor qo'yadi.</p>";
  $('out2').innerHTML = h; $('pdfmsg').hidden = true;
  $('repeat').hidden = fresh; $('wavsave').hidden = !exam.sound;
  if (exam.sound) mountPlayer('out2');
}
function pdfMsg(t, cls) { const m = $('pdfmsg'); m.hidden = !t; m.className = 'note ' + (cls || ''); m.innerHTML = t; }
$('pdf').onclick = () => {
  const { r, c, d, p, age } = report(), s = exam.sound; pdfMsg('');
  const o = { name: fio(p), birth: `${birthText(p)} (${age} yosh)`, date: dateText(d), dx: c.title, healthy: /healthy|mild/.test(c.status), note: c.note,
    basis: c.basis.join(', '), others: c.others.join('; '), tests: c.tests, refer: c.refer, urgent: r.urgent.join('; '), emergency: r.emergency,
    sound: s ? `Nafas tezligi: ${rateText(s)}. Hushtaksimon tovush: ${wheezeText(s)}. Yozuv sifati: ${QL[s.quality]}.` : 'Nafas yozuvi qilinmagan.' };
  if (!exam.answers) o.sound += " Shikoyatlar so'ralmagan.";
  N.savePdf(JSON.stringify(o), `Xulosa ${p.last} ${p.first} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.pdf`.replace(/[\\/:*?"<>|]/g, ''));
};
window.onWav = st => { if (st !== 'cancel') pdfMsg(st === 'ok' ? 'Ovoz fayli tayyor.' : 'Ovoz fayli saqlanmadi.', st === 'ok' ? '' : 'bad'); };
window.onPdf = st => {
  if (st === 'ok') { pdfMsg("PDF tayyor.<br><button class='link' id='openpdf'>PDF ni ochish</button>"); $('openpdf').onclick = () => { if (!N.openPdf()) pdfMsg("PDF saqlandi, lekin telefonda uni ochadigan dastur topilmadi.", 'warn'); }; }
  else if (st === 'error') pdfMsg("PDF saqlanmadi. Qayta urinib ko'ring.", 'bad');
};

/* --- tugmalar --- */
$('new').onclick = () => newExam();
$('rec').onclick = () => recording ? finish() : begin();
$('skip').onclick = () => { resetRec(); show('q'); };
$('rerec').onclick = () => { resetRec(); exam.first = null; msg(''); show('rec'); };
$('toq').onclick = () => show('q');
$('finish').onclick = () => { exam.answers = null; conclude(); };
$('confirm').onclick = () => { const f = exam.sound; resetRec(); exam.first = f && f.wheeze !== 'unknown' ? f : exam.first; msg('Yana bir marta, xuddi shunday yozing.'); show('rec'); };
$('wavsave').onclick = () => N.saveWav(String(exam.id), `Nafas ${fio(exam.patient)} ${exam.id}.wav`.replace(/[\\/:*?"<>|]/g, ''));
$('eval').onclick = evaluate;
$('edit').onclick = () => { fillForm(); show('q'); };
$('repeat').onclick = () => newExam(exam.patient);
$('tohome').onclick = () => show('home');
$('del').onclick = () => ask(`${fio(exam.patient)} yozuvi va ovozi o'chiriladi. Qaytarib bo'lmaydi.`, () => { N.remove(String(exam.id)); dropPlayer(); load(); show('home'); });
$('about').onclick = () => { prev = current; show('about'); };
$('closeabout').onclick = () => { try { localStorage.setItem('seen', '2'); } catch (e) {} show(prev); };
window.onBack = () => {   // true bo'lsa ilova o'zi hal qildi
  if (!$('ask').hidden) { $('ask').hidden = true; return true; }
  if (recording) { N.stop(); setRec(false); resetRec(); return true; }
  const to = { about: prev, pat: 'home', rec: 'pat', snd: 'pat', q: exam && exam.id ? 'res' : exam && exam.sound ? 'snd' : 'rec', res: 'home' }[current];
  if (!to || to === current) return false;
  show(to); return true;
};
// iPhone: tepadagi strelka va chap chetdan surish. Yozish paytida ishlamaydi, yozuv bexosdan yo'qolmasin.
window.goBack = () => { if (!recording && !$('rec').disabled) onBack(); };
$('back').onclick = goBack;
document.addEventListener('visibilitychange', () => { if (document.hidden) stopPlay(); });
addEventListener('resize', () => { draw(); paint(); });
load();
let seen = null; try { seen = localStorage.getItem('seen'); } catch (e) {}
show(seen === '2' ? 'home' : 'about');
