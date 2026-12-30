/* Dr. E'zoza: tovush tahlili va so'rovnoma mantiqi.
   Tasodifiy son yo'q: bir xil yozuv va bir xil javob doim bir xil natija beradi.
   DOM'ga bog'liq emas, shuning uchun iOS versiyasida ham shu fayl ishlatiladi. */
(function (root) {
'use strict';
const ENV_HZ = 20;          // nafas konverti: sekundiga 20 o'lchov
const MIN_SEC = 20, MAX_SEC = 60;
const BAND = [100, 2000];   // nafas tovushi tahlil qilinadigan oraliq, Hz

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, ang = -2 * Math.PI / len;
    for (let k = 0; k < h; k++) {
      const c = Math.cos(ang * k), s = Math.sin(ang * k);
      for (let i = k; i < n; i += len) {
        const m = i + h, xr = re[m] * c - im[m] * s, xi = re[m] * s + im[m] * c;
        re[m] = re[i] - xr; im[m] = im[i] - xi; re[i] += xr; im[i] += xi;
      }
    }
  }
}
const hannCache = {};
function hann(n) {
  if (!hannCache[n]) hannCache[n] = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n));
  return hannCache[n];
}
function frameSize(fs) { return fs >= 32000 ? 2048 : 1024; }

function powerSpectrum(x, start, n) {
  const w = hann(n), re = new Float64Array(n), im = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) mean += x[start + i] || 0;
  mean /= n;
  for (let i = 0; i < n; i++) re[i] = ((x[start + i] || 0) - mean) * w[i];
  fft(re, im);
  const p = new Float64Array(n / 2);
  const norm = 1 / (n * n * 0.375 / 2);
  for (let k = 0; k < n / 2; k++) p[k] = (re[k] * re[k] + im[k] * im[k]) * norm;
  return p;
}
function toDb(pow) { return pow > 1e-14 ? 10 * Math.log10(pow) : -140; }
function median(a) { const s = Array.from(a).sort((x, y) => x - y); return s[s.length >> 1]; }
function percentile(a, p) {
  const s = Array.from(a).sort((x, y) => x - y);
  return s[Math.floor(p * (s.length - 1))];
}
function movingAvg(a, win) {
  const n = a.length, half = Math.floor(win / 2), ps = [0], out = new Array(n);
  for (let i = 0; i < n; i++) ps.push(ps[i] + a[i]);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - half), hi = Math.min(n, i + half + 1);
    out[i] = (ps[hi] - ps[lo]) / (hi - lo);
  }
  return out;
}

function bandEnvelope(x, fs) {
  const n = frameSize(fs), hop = Math.round(fs / ENV_HZ), out = [];
  const lo = Math.ceil(BAND[0] * n / fs), hi = Math.floor(BAND[1] * n / fs);
  for (let s = 0; s + n <= x.length; s += hop) {
    const p = powerSpectrum(x, s, n);
    let sum = 0;
    for (let k = lo; k <= hi; k++) sum += p[k];
    out.push(Math.sqrt(sum));
  }
  return out;
}

/* Nafas tezligi: har bir nafas tovushi (kirish yoki chiqish) alohida topiladi va sanaladi.
   Bir tekis ritm talab qilinmaydi. Kirish va chiqishni ajratib bo'lmasa, both = true. */
function breathRate(env, fs) {
  const sm = movingAvg(movingAvg(env, Math.round(0.35 * fs)), Math.round(0.25 * fs));
  const db = sm.map(v => toDb(v * v)), n = db.length;
  const range = percentile(db, 0.92) - percentile(db, 0.08);
  const minProm = Math.max(3, 0.2 * range);
  // cho'qqi va chuqurliklar ketma-ketligi (gisterezis)
  const pk = [], val = [];
  let up = true, ext = 0, lastVal = 0;
  for (let i = 1; i < n; i++) {
    if (up) {
      if (db[i] > db[ext]) ext = i;
      else if (db[ext] - db[i] >= minProm) {
        if (db[ext] - db[lastVal] >= minProm || !pk.length) pk.push(ext);
        up = false; ext = i;
      }
    } else if (db[i] < db[ext]) ext = i;
    else if (db[i] - db[ext] >= minProm) { val.push(ext); lastVal = ext; up = true; ext = i; }
  }
  const peaks = pk.filter(i => db[i] > percentile(db, 0.08) + 0.22 * range);
  const k = peaks.length, out = { rate: null, both: false, bursts: k, times: peaks.map(i => i / fs) };
  if (k < 5) return Object.assign(out, { reason: 'few' });
  const span = (peaks[k - 1] - peaks[0]) / fs, perMin = 60 * (k - 1) / span;
  if (perMin < 8 || perMin > 120) return Object.assign(out, { reason: 'noperiod' });
  /* Bitta nafasda 1 yoki 2 ta tovush eshitiladi, demak haqiqiy tezlik perMin/2 va perMin orasida.
     Aniq son faqat ikkinchi, mustaqil usul (avtokorrelyatsiya) ham shuni tasdiqlasa aytiladi. */
  const lg = movingAvg(env, 10).map(v => Math.log(v + 1e-9)), tr = movingAvg(lg, n > 300 ? 240 : 200), x = lg.map((v, i) => v - tr[i]);
  const v0 = x.reduce((p, v) => p + v * v, 0) / n, r = [], L0 = fs;
  for (let l = L0; l < Math.min(10 * fs, Math.floor(n * 0.6)); l++) { let q = 0; for (let i = 0; i + l < n; i++) q += x[i] * x[i + l]; r.push(q / (n - l) / v0); }
  // cho'qqi: berilgan tezlik (±15%) atrofidagi eng kuchli takrorlanish
  const at = f => { let m = -1; for (let i = 1; i + 1 < r.length; i++) { const c = 60 * fs / (L0 + i); if (Math.abs(c - f) < 0.15 * c && r[i] > r[i - 1] && r[i] >= r[i + 1] && (m < 0 || r[i] > r[m])) m = i; } return m; };
  const full = at(perMin / 2), halfP = at(perMin);
  // to'liq davr yarim davrdan sezilarli kuchli bo'lsagina kirish va chiqish ishonchli ajratilgan hisoblanadi
  if (full > 0 && r[full] >= 0.5 && r[full] >= 0.9 * Math.max(...r.slice(Math.max(0, full - 5))) && r[full] - (halfP > 0 ? r[halfP] : 0) >= 0.15)
    return Object.assign(out, { rate: 60 * fs / (L0 + full), both: false, reason: 'ok' });
  return Object.assign(out, { rate: perMin, both: true, reason: 'ok' });
}

/* Bir kadrdagi atrofidan keskin ajralib turgan ohang cho'qqilari */
function tonalPeaks(p, binHz, minDb) {
  const db = Array.from(p.subarray(0, Math.ceil(2400 / binHz)), toDb);
  const near = Math.round(45 / binHz), far = Math.round(260 / binHz), out = [];
  const lo = Math.ceil(100 / binHz), hi = Math.floor(2000 / binHz);
  for (let k = lo; k <= hi; k++) {
    if (db[k] <= db[k - 1] || db[k] < db[k + 1]) continue;
    const nb = [];
    for (let j = near; j <= far; j++) {
      if (k - j >= 1) nb.push(db[k - j]);
      if (k + j < db.length) nb.push(db[k + j]);
    }
    const prom = db[k] - median(nb);
    if (prom >= minDb) {
      const a = db[k - 1], b = db[k], c = db[k + 1], den = a - 2 * b + c;
      out.push({ f: (k + (den ? 0.5 * (a - c) / den : 0)) * binHz, prom, db: db[k] });
    }
  }
  return out;
}
/* Inson ovozi (gapirish, ingrash): bir asosiy ohangning 4+ garmonikasi */
function looksLikeVoice(peaks) {
  if (peaks.length < 4) return false;
  for (const q of peaks) for (let m = 1; m <= 6; m++) {
    const f0 = q.f / m;
    if (f0 < 75 || f0 > 400) continue;
    const hit = new Set();
    for (const z of peaks) {
      const h = Math.round(z.f / f0);
      if (h >= 1 && h <= 14 && Math.abs(z.f - h * f0) < 9 + 0.012 * z.f) hit.add(h);
    }
    // ketma-ket garmonikalar talab qilinadi, tasodifiy mos kelish emas
    for (const h of hit) if (hit.has(h + 1) && hit.has(h + 2) && hit.has(h + 3) && hit.size >= 0.6 * peaks.length) return true;
  }
  return false;
}

/* Hushtaksimon (musiqiy, uzluksiz) tovush qidirish: 150-1600 Hz, kamida ~0.16 s */
function findWheeze(x, fs) {
  const n = frameSize(fs), hop = Math.round(0.032 * fs), binHz = fs / n, dt = hop / fs;
  let open = [];
  const done = [];
  let frames = 0, voiceFrames = 0;
  const near = [];
  for (let s = 0; s + n <= x.length; s += hop, frames++) {
    const peaks = tonalPeaks(powerSpectrum(x, s, n), binHz, 10);
    const voice = looksLikeVoice(peaks);
    if (voice) voiceFrames++;
    const strong = peaks.filter(q => q.prom >= 14 && q.f >= 150 && q.f <= 1600);
    near.push(strong.map(q => q.f));
    const used = new Set(), next = [];
    for (const t of open) {
      let best = null;
      for (const q of strong) {
        if (used.has(q)) continue;
        const d = Math.abs(q.f - t.f);
        if (d < Math.max(30, 0.06 * t.f) && (!best || d < Math.abs(best.f - t.f))) best = q;
      }
      if (best) {
        used.add(best);
        t.f = best.f; t.sum += best.f; t.len++; t.end = frames; t.voice += voice ? 1 : 0; t.miss = 0; next.push(t);
      } else if (t.miss < 1) { t.miss++; next.push(t); } else done.push(t);
    }
    for (const q of strong) if (!used.has(q)) next.push({ f: q.f, sum: q.f, len: 1, start: frames, end: frames, voice: voice ? 1 : 0, miss: 0 });
    open = next;
  }
  const all = done.concat(open).filter(t => t.len >= 5);
  let hum = false;
  const good = [];
  for (const t of all) {
    const f = t.sum / t.len;
    const present = near.filter(a => a.some(v => Math.abs(v - f) < 20)).length / frames;
    if (present > 0.5 || t.len * dt > 4.5) { hum = true; continue; }   // ventilyator, elektr shovqini
    if (t.voice > 0.4 * t.len) continue;
    good.push({ start: t.start * dt, dur: (t.end - t.start + 1) * dt, freq: f });
  }
  // bir vaqtdagi bir nechta ohang bitta epizod
  good.sort((a, b) => a.start - b.start);
  const eps = [];
  for (const g of good) {
    const l = eps[eps.length - 1];
    if (l && g.start < l.start + l.dur + 0.15) l.dur = Math.max(l.dur, g.start + g.dur - l.start);
    else eps.push(Object.assign({}, g));
  }
  const total = eps.reduce((a, e) => a + e.dur, 0);
  return { episodes: eps, total, hum, voiceSec: voiceFrames * dt,
           found: eps.length >= 2 && total >= 0.5,
           freq: eps.length ? median(eps.map(e => e.freq)) : null };
}

/* To'liq tahlil. x: Float32Array [-1..1] */
function analyze(x, fs) {
  const o = { duration: x.length / fs, problems: [] };
  // mikrofon ulanishidagi boshlang'ich "chiq" tovushini tashlab yuborish
  const y = x.subarray(Math.min(Math.round(0.5 * fs), x.length));
  let peak = 0, clip = 0;
  for (let i = 0; i < y.length; i++) { const a = Math.abs(y[i]); if (a > peak) peak = a; if (a > 0.985) clip++; }
  o.clipped = clip / y.length > 0.001;
  if (peak < 2e-4) { o.quality = 'silent'; o.breath = { rate: null, reason: 'silent' }; o.wheeze = 'unknown'; return o; }
  if (o.duration < MIN_SEC) { o.quality = 'short'; o.breath = { rate: null, reason: 'short' }; o.wheeze = 'unknown'; return o; }
  const env = bandEnvelope(y, fs), sm = movingAvg(env, 10);
  const lv = v => toDb(v * v);
  o.snr = lv(percentile(sm, 0.95)) - lv(percentile(sm, 0.10));
  const w = findWheeze(y, fs);
  o.wheezeInfo = w;
  o.voice = w.voiceSec > 1;
  o.hum = w.hum;
  o.breath = breathRate(env, ENV_HZ);
  if (o.snr < 6) o.breath = Object.assign(o.breath, { rate: null, reason: 'noise' });
  if (o.voice && o.breath.rate) o.breath = Object.assign(o.breath, { rate: null, reason: 'voice' });
  o.env = env; o.envHz = ENV_HZ;
  o.quality = o.snr >= 12 && !o.clipped && !o.voice ? 'good' : o.snr >= 6 ? 'mid' : 'bad';
  // "topilmadi" deyish uchun ham nafas haqiqatan eshitilgan bo'lishi shart
  const audible = o.quality !== 'bad' && !!o.breath.rate && !o.clipped;
  const m = root.Wheeze.score(y, fs);   // o'rgatilgan model; findWheeze faqat gapirish va guvillashni aniqlaydi
  o.wheezeScore = m.score;
  o.wheeze = o.voice || o.clipped || o.snr < 6 ? 'unknown' : m.found ? 'found' : !audible ? 'unknown' : m.maybe ? 'maybe' : 'notfound';
  return o;
}

/* ---------- So'rovnoma: ochiq qoidalar, ball yig'indisi ---------- */
const CONDITIONS = [
  { key: 'urti', name: "Yuqori nafas yo'llari infektsiyasi (shamollash)",
    spec: 'terapevt yoki oilaviy shifokor',
    desc: "Burun, tomoq va hiqildoqning odatda virusli infektsiyasi. Ko'pincha o'z-o'zidan o'tadi, belgilar kuchaysa shifokorga ko'rining.",
    need: a => a.throat && (a.cough !== 'none' || a.fever) && a.dysp === 'none',
    rules: a => [[a.throat, 3, "tomoq og'rig'i yoki tumov"], [a.cough !== 'none' && a.dur === 'lt1', 2, "yo'tal 1 haftadan kam"],
      [a.dysp === 'none', 1, "nafas qisishi yo'q"], [a.fever, 1, 'isitma'], [a.dysp !== 'none', -2], [a.wheeze, -1]] },
  { key: 'lrti', name: "Pastki nafas yo'llarining o'tkir infektsiyasi (masalan, o'tkir bronxit)",
    spec: 'terapevt yoki pulmonolog',
    desc: "Bronxlarning o'tkir infektsiyasi. Odatda yo'tal, balg'am va ba'zan isitma bilan kechadi.",
    need: a => a.cough === 'wet' && a.dur !== 'gt3' && (a.fever || a.dysp !== 'none' || a.wheeze || a.pain),
    rules: a => [[a.cough === 'wet', 2, "balg'amli yo'tal"], [a.cough === 'dry', 1, "quruq yo'tal"],
      [a.dur === 'lt1' || a.dur === '1to3', 1, "o'tkir boshlanish (3 haftagacha)"], [a.fever, 1, 'isitma'], [a.pain, 1, "ko'krak og'rig'i"],
      [a.dysp !== 'none', 1, 'nafas qisishi'], [a.wheeze, 1, 'xirillash'], [a.throat, 1, "tomoq og'rig'i yoki tumov"], [a.dur === 'gt3', -1]] },
  { key: 'pneu', name: 'Pnevmoniya (zotiljam)', spec: "terapevt yoki pulmonolog (ko'pincha rentgen va qon tahlili kerak)",
    desc: "O'pka to'qimasining yallig'lanishi. Tashxis uchun shifokor ko'rigi va ko'krak qafasi rentgeni kerak.",
    need: a => a.fever && a.cough !== 'none' && (a.dysp !== 'none' || a.pain),
    rules: a => [[a.fever, 3, 'isitma'], [a.cough !== 'none', 1, "yo'tal"], [a.dysp !== 'none', 2, 'nafas qisishi'],
      [a.pain, 2, "nafas olganda ko'krak og'rig'i"], [a.dur === 'lt1' || a.dur === '1to3', 1, "o'tkir boshlanish (3 haftagacha)"],
      [a.blood, 1, "balg'amda qon"], [a.dur === 'gt3', -1]] },
  { key: 'asth', name: 'Bronxial astma', spec: 'pulmonolog yoki allergolog (spirometriya)',
    desc: "Nafas yo'llarining surunkali yallig'lanishi. Xirillash, xurujsimon yo'tal va nafas qisishi bilan kechadi.",
    need: a => a.episodic && (a.wheeze || a.sound) && (a.dysp !== 'none' || a.cough !== 'none'),
    rules: a => [[a.wheeze, 3, 'xirillash'], [a.sound, 1, 'ovozda tasdiqlangan hushtak'], [a.episodic, 3, 'xurujsimon belgilar'],
      [a.dysp !== 'none', 1, 'nafas qisishi'], [a.dur === 'gt3', 1, 'uzoq yoki qaytalanuvchi belgilar'], [a.age !== '40', 1, '40 yoshdan kichik'],
      [a.cough === 'dry', 1, "quruq yo'tal"], [a.fever, -2]] },
  { key: 'copd', name: "Surunkali obstruktiv o'pka kasalligi (KOAH)", spec: 'pulmonolog (spirometriya)',
    desc: "Asosan chekish bilan bog'liq surunkali kasallik. Uzoq yo'tal va zo'riqishda nafas qisishi bilan kechadi.",
    need: a => a.age === '40' && a.smoke === 'yes' && a.dur === 'gt3' && a.dysp !== 'none' && (a.cough !== 'none' || a.wheeze || a.sound),
    rules: a => [[a.smoke === 'yes', 3, 'chekish'], [a.age === '40', 2, '40 yosh va undan katta'], [a.dur === 'gt3', 2, '3 haftadan uzoq belgilar'],
      [a.cough !== 'none' && a.dur === 'gt3', 1, "surunkali yo'tal"], [a.dysp === 'exertion', 2, "zo'riqishda nafas qisishi"],
      [a.wheeze, 1, 'xirillash'], [a.sound, 1, 'ovozda tasdiqlangan hushtak'], [a.fever, -1]] }
];
function evaluate(a) {
  const urgent = [];
  if (a.blue) urgent.push("lab yoki barmoqlar ko'karishi");
  if (a.dysp === 'rest') urgent.push('dam olganda ham nafas qisishi');
  if (a.blood) urgent.push("balg'amda qon");
  if (a.fever && a.dysp !== 'none') urgent.push('isitma bilan birga nafas qisishi');
  if (a.pain && a.dysp !== 'none') urgent.push("ko'krak og'rig'i bilan birga nafas qisishi");
  if (a.age === 'child' && a.dysp === 'exertion') urgent.push('bolada nafas qisishi');
  const items = [];
  for (const c of CONDITIONS) {
    if (!c.need(a)) continue;
    let score = 0; const matched = [];
    for (const [cond, pts, label] of c.rules(a)) if (cond) { score += pts; if (pts > 0) matched.push(label); }
    if (score >= 5) items.push({ key: c.key, name: c.name, desc: c.desc, spec: c.spec, score, level: score >= 7 ? 'high' : 'mid', matched });
  }
  items.sort((x, y) => y.score - x.score);
  const any = a.cough !== 'none' || a.dysp !== 'none' || a.fever || a.wheeze || a.episodic || a.throat || a.pain || a.blood || a.blue;
  return { urgent, emergency: !!a.blue || a.dysp === 'rest', items, any,
           longCough: a.cough !== 'none' && a.dur === 'gt3' };
}
/* Tavsiya etiladigan tekshiruvlar: birinchisi eng zaruri */
const TESTS = {
  urti: ["Terapevt ko'rigi: tomoq va o'pkani eshitish", "Isitma 3 kundan oshsa: umumiy qon tahlili"],
  lrti: ["O'pkani stetoskop bilan eshitish (auskultatsiya)", "Umumiy qon tahlili va C-reaktiv oqsil", "Zotiljamni istisno qilish uchun ko'krak qafasi rentgeni (shifokor qaroriga ko'ra)"],
  pneu: ["Ko'krak qafasi rentgeni", "Qondagi kislorodni o'lchash (pulsoksimetriya)", "Umumiy qon tahlili va C-reaktiv oqsil"],
  asth: ["Spirometriya, bronxolitik sinov bilan", "Pikfloumetriya (kunlik kuzatuv)", "Allergolog ko'rigi va allergiya sinamalari"],
  copd: ["Spirometriya, bronxolitikdan keyin", "Ko'krak qafasi rentgeni", "Qondagi kislorodni o'lchash (pulsoksimetriya)"]
};
/* Ovoz bo'yicha hukm. Hushtak faqat ikki yozuvda ketma-ket topilsa tasdiqlangan hisoblanadi. */
function voice(sound) {
  if (!sound || sound.wheeze === 'unknown') return 'none';
  if (sound.wheeze === 'found') return sound.confirmed ? 'wheeze' : 'maybe';
  return sound.wheeze === 'maybe' ? 'maybe' : 'normal';
}
/* Yakuniy xulosa. a = null: shikoyatlar kiritilmagan, natija faqat ovozdan. */
function conclude(a, r, sound) {
  const v = voice(sound), c = { voice: v, status: '', title: '', note: '', others: [], basis: [], tests: [], refer: '' };
  const kind = t => t.split(/[ ,:]/)[0];   // bir xil tekshiruv ikki marta yozilmasin
  const add = t => { if (!c.tests.some(x => x === t || (kind(x) === kind(t) && /^(Spirometriya|Ko'krak|Umumiy)$/.test(kind(t))))) c.tests.push(t); };
  const heard = { normal: "Ovozda hushtak topilmadi.", wheeze: "Ovozda hushtak ikki yozuvda tasdiqlandi.", maybe: "Ovozda noaniq tovush bor, u tasdiqlanmagan.", none: "Ovoz baholanmadi." }[v];
  if (a && r.items.length) {
    const m = r.items[0];
    c.status = 'cond'; c.title = m.name; c.basis = m.matched; c.refer = m.spec; c.level = m.level;
    c.note = heard + (v === 'wheeze' ? '' : ' Bu taxmin faqat shikoyatlarga asoslangan.');
    c.others = r.items.slice(1, 3).map(i => i.name);
    TESTS[m.key].forEach(add);
    r.items.slice(1, 3).forEach(i => add(TESTS[i.key][0]));
    if (v === 'wheeze') add('Spirometriya, bronxolitik sinov bilan');
  } else if (v === 'wheeze') {
    c.status = 'sound'; c.title = "Nafas yo'llari torayganiga xos tovush (hushtak)";
    c.note = "Hushtak ikki yozuvda ham eshitildi. U astma, KOAH yoki bronxitda uchraydi, lekin qaysi biri ekanini ovozdan aytib bo'lmaydi.";
    c.refer = 'pulmonolog'; add("Spirometriya, bronxolitik sinov bilan"); add("O'pkani stetoskop bilan eshitish (auskultatsiya)");
  } else if (a && r.any) {
    // nom aytilmaydi, lekin uzoq yoki nafasga ta'sir qiladigan shikoyat e'tiborsiz qolmaydi
    const breath = a.dysp !== 'none' || a.wheeze || a.episodic, serious = r.urgent.length || breath || a.dur === 'gt3' || a.pain;
    c.status = serious ? 'unclear' : 'mild'; c.title = serious ? "Shifokor ko'rigi kerak" : 'Aniq kasallik belgisi topilmadi';
    c.note = heard + (serious ? " Shikoyatlar biror kasallikni aniq ko'rsatmaydi, lekin sababini shifokor aniqlashi kerak." : ' Shikoyatlar umumiy, ular biror kasallikni aniq ko\'rsatmaydi.');
    c.refer = 'terapevt yoki oilaviy shifokor';
    if (serious) { add("Terapevt ko'rigi va o'pkani stetoskop bilan eshitish"); if (breath) add('Spirometriya'); if (a.fever) add('Umumiy qon tahlili va C-reaktiv oqsil'); }
    else add(a.fever ? "Isitma 3 kundan oshsa yoki nafas qisilsa, darhol terapevtga boring" : "Shikoyat bir haftada o'tmasa yoki kuchaysa, terapevt ko'rigi");
  } else if (v === 'maybe' && !sound.second) {
    c.status = 'retry'; c.title = 'Ikkinchi yozuv kerak';
    c.note = "Birinchi yozuvda hushtakka o'xshash tovush bor, lekin u tasdiqlanmagan. Hozircha sog'lom ham, kasal ham deb bo'lmaydi."; add('Nafasni yana bir marta yozing'); add("Tovush takrorlansa: spirometriya");
  } else if (v === 'none') {
    c.status = 'retry'; c.title = a ? "Shikoyat yo'q, ovoz baholanmadi" : 'Ovoz baholanmadi';
    c.note = "Yozuvdan xulosa chiqarib bo'lmadi. Bu kasallik belgisi emas."; add('Tinch xonada nafasni qayta yozing');
  } else {
    c.status = 'healthy'; c.title = "Kasallik belgisi topilmadi";
    c.note = v === 'normal' ? "Nafas tovushida hushtak yo'q" + (a ? ", shikoyat ham yo'q" : '') + '. Bemor sog\'lom bo\'lishi mumkin.'
                            : "Shubhali tovush ikki yozuvda tasdiqlanmadi, shuning uchun kasallik belgisi hisoblanmaydi.";
    if (a && a.smoke === 'yes' && a.age === '40') { add('Chekish sababli: spirometriya haqida shifokor bilan maslahat'); c.refer = 'terapevt'; }
    else add("Hozircha qo'shimcha tekshiruv shart emas. Yo'tal, nafas qisishi yoki isitma paydo bo'lsa, shifokorga boring");
  }
  if (a && a.blood) add("Balg'amda qon: ko'krak qafasi rentgeni yoki KT, pulmonolog ko'rigi");
  if (a && r.longCough) add("Yo'tal 3 haftadan oshgan: sil kasalligini istisno qilish uchun balg'am tahlili va rentgen");
  return c;
}
root.DSP = { fft, analyze, evaluate, conclude, voice, breathRate, findWheeze, bandEnvelope, powerSpectrum, frameSize, MIN_SEC, MAX_SEC };
})(typeof window !== 'undefined' ? window : globalThis);
if (typeof module !== 'undefined') module.exports = globalThis.DSP;
