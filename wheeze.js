/* Hushtakni o'rgatilgan kichik neyron tarmoq bilan topish. Hammasi telefonda, tasodifiylik yo'q. */
(function (root) {
'use strict';
const FS = 4000, N = 256, H = 64, M = 48, T = 188, STEP = 62;
/* 4 kHz ga o'tkazish: oynali sinc filtr */
function resample(x, fs) {
  if (fs === FS) return x;
  const n = Math.floor(x.length * FS / fs), out = new Float32Array(n), ratio = fs / FS, half = Math.ceil(24 * ratio);
  const cache = new Map();   // filtr faqat kasr qismga bog'liq: 16 kHz da 1 ta, 44.1 kHz da 40 ta
  for (let i = 0; i < n; i++) {
    const c = Math.floor(i * ratio + 1e-9), key = Math.round((i * ratio - c) * 1e6); let k = cache.get(key);
    if (!k) {
      k = new Float32Array(2 * half + 1); let g = 0;
      for (let j = -half; j <= half; j++) { const d = j - key / 1e6; if (Math.abs(d) > 24 * ratio) continue; const t = d / ratio, w = (t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)) * (0.54 + 0.46 * Math.cos(Math.PI * d / (24 * ratio))); k[j + half] = w; g += w; }
      for (let j = 0; j < k.length; j++) k[j] /= g;
      cache.set(key, k);
    }
    let s = 0; const a = Math.max(0, half - c), b = Math.min(k.length, x.length - c + half);
    for (let j = a, p = c - half + a; j < b; j++, p++) s += x[p] * k[j];
    out[i] = s;
  }
  return out;
}
const mel = f => 2595 * Math.log10(1 + f / 700), inv = m => 700 * (Math.pow(10, m / 2595) - 1);
const BANK = (() => {
  const e = Array.from({ length: M + 2 }, (_, i) => inv(mel(80) + (mel(1900) - mel(80)) * i / (M + 1))), d = FS / N;
  return Array.from({ length: M }, (_, i) => {
    const w = Math.max(e[i + 1] - e[i], d), u = Math.max(e[i + 2] - e[i + 1], d), r = Array.from({ length: N / 2 + 1 }, (_, k) => Math.max(0, Math.min((k * d - e[i + 1]) / w + 1, 1 - (k * d - e[i + 1]) / u)));
    const s = r.reduce((a, b) => a + b, 0); return r.map((v, k) => [k, v / s]).filter(p => p[1] > 0);
  });
})();
function logmel(x) {
  const n = 1 + Math.floor((x.length - N) / H), L = new Float32Array(n * M), win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let t = 0; t < n; t++) {
    let m = 0; for (let i = 0; i < N; i++) m += x[t * H + i]; m /= N;
    for (let i = 0; i < N; i++) { re[i] = (x[t * H + i] - m) * win[i]; im[i] = 0; }
    root.DSP.fft(re, im);
    for (let b = 0; b < M; b++) { let s = 0; for (const [k, v] of BANK[b]) s += v * (re[k] * re[k] + im[k] * im[k]); L[t * M + b] = Math.log(s + 1e-12); }
  }
  const col = new Float64Array(n);
  for (let b = 0; b < M; b++) {
    for (let t = 0; t < n; t++) col[t] = L[t * M + b];
    const s = Float64Array.from(col).sort(), md = n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2;
    for (let t = 0; t < n; t++) L[t * M + b] = (L[t * M + b] - md) / 3;
  }
  return { L, n };
}
let layers = null;
function init() {
  const m = root.WHEEZE_MODEL, s = atob(m.w), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  const f = new Float32Array(u.buffer); let p = 0; const take = n => f.subarray(p, p += n);
  layers = { conv: m.shapes.map(([o, i]) => ({ o, i, w: take(o * i * 9), b: take(o) })), fc: take(48 * 3), bias: take(1)[0] };
}
/* conv 3x3 + ReLU + maxpool 2x2 */
function block(x, C, h, w, l) {
  const W = w + 2, pad = new Float32Array(C * (h + 2) * W);
  for (let c = 0; c < C; c++) for (let y = 0; y < h; y++) pad.set(x.subarray((c * h + y) * w, (c * h + y + 1) * w), (c * (h + 2) + y + 1) * W + 1);
  const h2 = h >> 1, w2 = w >> 1, out = new Float32Array(l.o * h2 * w2), tmp = new Float32Array(h * w);
  for (let o = 0; o < l.o; o++) {
    tmp.fill(l.b[o]);
    for (let c = 0; c < C; c++) {
      const k = (o * C + c) * 9, q = l.w, a = q[k], b = q[k + 1], d = q[k + 2], e = q[k + 3], f = q[k + 4], g = q[k + 5], i0 = q[k + 6], j0 = q[k + 7], k0 = q[k + 8];
      for (let y = 0; y < h; y++) {
        let r0 = (c * (h + 2) + y) * W, r1 = r0 + W, r2 = r1 + W, t = y * w;
        for (let z = 0; z < w; z++, r0++, r1++, r2++, t++) tmp[t] += a * pad[r0] + b * pad[r0 + 1] + d * pad[r0 + 2] + e * pad[r1] + f * pad[r1 + 1] + g * pad[r1 + 2] + i0 * pad[r2] + j0 * pad[r2 + 1] + k0 * pad[r2 + 2];
      }
    }
    for (let y = 0; y < h2; y++) for (let z = 0; z < w2; z++) { const t = 2 * y * w + 2 * z; out[(o * h2 + y) * w2 + z] = Math.max(0, tmp[t], tmp[t + 1], tmp[t + w], tmp[t + w + 1]); }
  }
  return [out, l.o, h2, w2];
}
function net(img) {
  let s = [img, 1, M, T]; for (const l of layers.conv) s = block(s[0], s[1], s[2], s[3], l);
  const [x, C, h, w] = s; let z = layers.bias;
  for (let c = 0; c < C; c++) for (let y = 0; y < h; y++) { let m = -Infinity; for (let t = 0; t < w; t++) m = Math.max(m, x[(c * h + y) * w + t]); z += layers.fc[c * h + y] * m; }
  return 1 / (1 + Math.exp(-z));
}
/* Bazadagi yozuvlar ~20 s. Uzunroq yozuv shunday bo'laklarga bo'linadi, aks holda soxta signal ko'payardi. */
function score(x, fs) {
  if (!layers) init();
  const { L, n } = logmel(resample(x, fs)), p = [], img = new Float32Array(M * T);
  for (let a = 0; a < Math.max(1, n - T + 1); a += STEP) {
    img.fill(0); for (let t = 0; t < T && a + t < n; t++) for (let b = 0; b < M; b++) img[b * T + t] = L[(a + t) * M + b];
    p.push(net(img));
  }
  const parts = Math.max(1, Math.round(p.length / 18)), top = [];
  for (let k = 0; k < parts; k++) { const s = p.slice(Math.floor(k * p.length / parts), Math.floor((k + 1) * p.length / parts)).sort((a, b) => b - a).slice(0, 3); top.push(s.reduce((a, b) => a + b, 0) / s.length); }
  const v = top.reduce((a, b) => a + b, 0) / top.length;
  const m = root.WHEEZE_MODEL;
  return { score: v, found: v > m.thr, maybe: v > m.maybe };
}
root.Wheeze = { score, resample, logmel };
})(typeof window !== 'undefined' ? window : globalThis);
