"use strict";
/* DIPAK Recorder - helpers: DOM, formatting, settings, IndexedDB, audio utilities */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function fmtClock(sec, cs) {
  sec = Math.max(0, +sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = Math.floor(sec % 60);
  let t = (h ? pad(h) + ":" : "") + pad(m) + ":" + pad(s);
  if (cs) t += "." + pad(Math.floor(sec * 100 % 100));
  return t;
}
const fmtDur = sec => fmtClock(Math.round(sec || 0));
function fmtSize(b) {
  if (b < 1024) return b + " B";
  if (b < 1048576) return (b / 1024).toFixed(0) + " KB";
  if (b < 1073741824) return (b / 1048576).toFixed(1) + " MB";
  return (b / 1073741824).toFixed(2) + " GB";
}
function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) + ", " +
    d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}
function dayStart(ts) { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
function groupOf(ts, now = Date.now()) {
  const diff = Math.round((dayStart(now) - dayStart(ts)) / 864e5);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff <= 7) return "Past 7 days";
  if (diff <= 30) return "Past 30 days";
  return "Earlier";
}
const GROUP_ORDER = ["Today", "Yesterday", "Past 7 days", "Past 30 days", "Earlier"];

/* ---------- settings ---------- */
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
};
const MODES = {
  standard:  { n: "Standard",   noise: true,  echo: true,  agc: true,  stereo: false, br: 96000 },
  interview: { n: "Interview",  noise: true,  echo: false, agc: true,  stereo: false, br: 128000 },
  meeting:   { n: "Meeting",    noise: true,  echo: true,  agc: true,  stereo: false, br: 96000 },
  lecture:   { n: "Lecture",    noise: true,  echo: false, agc: true,  stereo: false, br: 96000 },
  music:     { n: "Music",      noise: false, echo: false, agc: false, stereo: true,  br: 192000 },
  memo:      { n: "Voice memo", noise: true,  echo: true,  agc: true,  stereo: false, br: 64000 }
};
const SETTING_DEFAULTS = {
  format: "auto", mode: "standard", deviceId: "", bitrate: 96000, stereo: false, noise: true, echo: true, agc: true,
  countdown: 0, maxMinutes: 0, silenceSec: 0, wake: true, vibrate: true, speed: 1, skip: 10, sort: "newest",
  confirmDelete: true, trashDays: 30, theme: "auto", counters: {}
};
const Settings = {
  data: null,
  load() { this.data = Object.assign({}, SETTING_DEFAULTS, LS.get("rec_settings", {})); return this.data; },
  get(k) { if (!this.data) this.load(); return this.data[k]; },
  set(k, v) { if (!this.data) this.load(); this.data[k] = v; LS.set("rec_settings", this.data); },
  applyMode(m) {
    const p = MODES[m]; if (!p) return;
    this.set("mode", m); this.set("noise", p.noise); this.set("echo", p.echo);
    this.set("agc", p.agc); this.set("stereo", p.stereo); this.set("bitrate", p.br);
  },
  nextName(mode) {
    const c = Object.assign({}, this.get("counters")); c[mode] = (c[mode] || 0) + 1; this.set("counters", c);
    return (MODES[mode] ? MODES[mode].n : "Standard") + " recording " + c[mode];
  }
};

/* ---------- IndexedDB ---------- */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("dipak-recorder", 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("recs", { keyPath: "id" }); d.createObjectStore("blobs", { keyPath: "id" }); };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  _req(store, mode, fn) {
    return new Promise((res, rej) => {
      const tx = this.db.transaction(store, mode); const out = fn(tx);
      tx.oncomplete = () => res(out && "result" in out ? out.result : undefined);
      tx.onerror = tx.onabort = () => rej(tx.error);
    });
  },
  all() { return this._req("recs", "readonly", tx => tx.objectStore("recs").getAll()); },
  get(id) { return this._req("recs", "readonly", tx => tx.objectStore("recs").get(id)); },
  async blob(id) { const r = await this._req("blobs", "readonly", tx => tx.objectStore("blobs").get(id)); return r ? r.blob : null; },
  put(rec, blob) {
    return this._req(["recs", "blobs"], "readwrite", tx => {
      tx.objectStore("recs").put(rec);
      if (blob) tx.objectStore("blobs").put({ id: rec.id, blob });
    });
  },
  async patch(id, p) { const r = await this.get(id); if (!r) return; Object.assign(r, p); await this.put(r); return r; },
  async remove(id) {
    const r = await this.get(id), keys = [id].concat(((r && r.layers) || []).map(l => id + ":" + l.id));
    return this._req(["recs", "blobs"], "readwrite", tx => { tx.objectStore("recs").delete(id); keys.forEach(k => tx.objectStore("blobs").delete(k)); });
  },
  putBlob(key, blob) { return this._req("blobs", "readwrite", tx => tx.objectStore("blobs").put({ id: key, blob })); },
  delBlob(key) { return this._req("blobs", "readwrite", tx => tx.objectStore("blobs").delete(key)); }
};

/* ---------- audio utilities ---------- */
const RATE = 44100;
let _ctx = null;
function audioCtx() { if (!_ctx) { const C = window.AudioContext || window.webkitAudioContext; try { _ctx = new C({ sampleRate: RATE }); } catch (e) { _ctx = new C(); } } return _ctx; }
async function decodeBlob(blob) { const ab = await blob.arrayBuffer(); return await audioCtx().decodeAudioData(ab); }
function makeBuffer(ch, len, rate) { return audioCtx().createBuffer(ch, Math.max(1, len), rate); }
function sliceBuffer(buf, s, e) {
  const a = Math.max(0, Math.floor(s * buf.sampleRate)), b = Math.min(buf.length, Math.floor(e * buf.sampleRate));
  const out = makeBuffer(buf.numberOfChannels, b - a, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) out.getChannelData(c).set(buf.getChannelData(c).subarray(a, b));
  return out;
}
function concatBuffers(list) {
  const rate = list[0].sampleRate, ch = Math.min(2, Math.max(...list.map(b => b.numberOfChannels)));
  const total = list.reduce((n, b) => n + b.length, 0);
  const out = makeBuffer(ch, total, rate); let off = 0;
  for (const b of list) {
    for (let c = 0; c < ch; c++) out.getChannelData(c).set(b.getChannelData(Math.min(c, b.numberOfChannels - 1)), off);
    off += b.length;
  }
  return out;
}
function encodeWav(buf) {
  const ch = buf.numberOfChannels, len = buf.length, rate = buf.sampleRate, bytes = len * ch * 2;
  const ab = new ArrayBuffer(44 + bytes), v = new DataView(ab);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + bytes, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, rate, true); v.setUint32(28, rate * ch * 2, true);
  v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, bytes, true);
  const data = []; for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) {
    const s = Math.max(-1, Math.min(1, data[c][i])); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2;
  }
  return new Blob([ab], { type: "audio/wav" });
}
function computePeaks(buf, n = 240) {
  const d = buf.getChannelData(0), step = Math.max(1, Math.floor(d.length / n)), out = [];
  for (let i = 0; i < n; i++) { let m = 0; const s = i * step, e = Math.min(d.length, s + step); for (let j = s; j < e; j += 8) { const a = Math.abs(d[j]); if (a > m) m = a; } out.push(+Math.min(1, m).toFixed(3)); }
  return out;
}
function resamplePeaks(arr, n = 240) {
  if (!arr.length) return new Array(n).fill(0);
  const out = [];
  for (let i = 0; i < n; i++) {
    const s = Math.floor(i * arr.length / n), e = Math.max(s + 1, Math.floor((i + 1) * arr.length / n)); let m = 0;
    for (let j = s; j < e && j < arr.length; j++) if (arr[j] > m) m = arr[j];
    out.push(+m.toFixed(3));
  }
  return out;
}
/* pure silence detector: state {last}; returns true when silence lasted >= sec seconds */
function silenceCheck(level, now, state, thresh, sec) {
  if (!sec || sec <= 0) return false;
  if (state.last == null || level > thresh) state.last = now;
  return now - state.last >= sec * 1000;
}
function pickMime(fmt) {
  const list = {
    auto: ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"],
    webm: ["audio/webm;codecs=opus", "audio/webm"], m4a: ["audio/mp4"], ogg: ["audio/ogg;codecs=opus"], wav: ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"]
  }[fmt] || [];
  if (!window.MediaRecorder) return "";
  for (const m of list) { try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) { } }
  for (const m of ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"]) { try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) { } }
  return "";
}
const extOf = m => /mp4|m4a|aac/.test(m) ? "m4a" : /ogg/.test(m) ? "ogg" : /wav/.test(m) ? "wav" : "webm";

/* ---------- UI helpers: toast, modal, bottom sheet ---------- */
let toastT = null;
function toast(msg, ms = 2400) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), ms);
}
function ask(o) {
  return new Promise(res => {
    const m = $("#modal"), b = $("#modalBox");
    b.innerHTML = (o.title ? '<h3>' + esc(o.title) + '</h3>' : "") + (o.msg ? '<p>' + esc(o.msg) + '</p>' : "") +
      (o.input != null ? '<input id="modalIn" class="inp" maxlength="120" value="' + esc(o.input) + '" placeholder="' + esc(o.placeholder || "") + '">' : "") +
      '<div class="mbtns">' + (o.buttons || [{ t: "OK", v: true }]).map((x, i) => '<button class="mb ' + (x.cls || "") + '" data-i="' + i + '">' + esc(x.t) + '</button>').join("") + '</div>';
    m.classList.add("open");
    const inp = $("#modalIn"); if (inp) { inp.focus(); inp.select(); }
    const done = v => { m.classList.remove("open"); res(v); };
    b.onclick = e => { const bt = e.target.closest(".mb"); if (!bt) return; const x = (o.buttons || [{ v: true }])[+bt.dataset.i]; done(inp && x.v === true ? inp.value : x.v); };
    m.onclick = e => { if (e.target === m && !o.locked) done(o.input != null ? null : false); };
    if (inp) inp.onkeydown = e => { if (e.key === "Enter") done(inp.value); };
  });
}
const confirmBox = (title, msg, yes = "Delete") => ask({ title, msg, buttons: [{ t: "Cancel", v: false }, { t: yes, v: true, cls: "danger" }] });
function sheet(title, items) {
  return new Promise(res => {
    const s = $("#sheet"), b = $("#sheetBox");
    b.innerHTML = (title ? '<div class="sh-t">' + esc(title) + '</div>' : "") + items.map((x, i) =>
      '<button class="sh-i ' + (x.cls || "") + (x.on ? " on" : "") + '" data-i="' + i + '">' + esc(x.t) + (x.on ? '<span>✓</span>' : "") + '</button>').join("");
    s.classList.add("open");
    const done = v => { s.classList.remove("open"); res(v); };
    b.onclick = e => { const bt = e.target.closest(".sh-i"); if (bt) done(items[+bt.dataset.i].v); };
    s.onclick = e => { if (e.target === s) done(undefined); };
  });
}
function icon(n) {
  const P = {
    back: "M15 5l-7 7 7 7", more: "M12 6v.01M12 12v.01M12 18v.01", search: "M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5",
    star: "M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z", play: "M7 4l13 8-13 8z", pause: "M8 5v14M16 5v14",
    stop: "M6 6h12v12H6z", mic: "M12 3a3 3 0 00-3 3v6a3 3 0 006 0V6a3 3 0 00-3-3zM6 11a6 6 0 0012 0M12 17v4", flag: "M6 21V4M6 4h11l-2 4 2 4H6",
    text: "M5 6V4h14v2M12 4v16M9 20h6", cam: "M4 8h3l2-3h6l2 3h3v11H4zM12 11a3 3 0 100 6 3 3 0 000-6z", trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
    check: "M5 12l5 5 9-10", close: "M6 6l12 12M18 6L6 18", fwd: "M13 6l6 6-6 6M5 6l6 6-6 6", rew: "M11 6l-6 6 6 6M19 6l-6 6 6 6",
    loop: "M17 2l4 4-4 4M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 01-3 3H3", share: "M12 3v12M7 8l5-5 5 5M5 14v6h14v-6",
    dl: "M12 4v12M7 11l5 5 5-5M5 20h14", cut: "M6 6a3 3 0 100 .01M6 18a3 3 0 100 .01M8 8l12 10M8 16L20 6", merge: "M6 4v6a6 6 0 006 6h0a6 6 0 006-6V4M12 16v5",
    edit: "M4 20h4L19 9l-4-4L4 16z", layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5", script: "M5 4h14v16H5zM8 9h8M8 13h8M8 17h5", wand: "M4 20L15 9M14 4v3M12.5 5.5h3M19 10v3M17.5 11.5h3M18 3v2M17 4h2", chev: "M6 9l6 6 6-6", restore: "M4 12a8 8 0 108-8M4 4v5h5"
  };
  return '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + (P[n] || "") + '"' + (n === "play" ? ' fill="currentColor"' : "") + '/></svg>';
}

/* ---------- voice effects (simple signal processing, not AI) ---------- */
function peakOf(buf) { let m = 0; for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > m) m = a; } } return m; }
function scaleBuf(buf, k) { for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k; } }
function normalizeBuf(buf, target = 0.95) { const p = peakOf(buf); if (p > 0.0001) scaleBuf(buf, target / p); }
/* soft noise gate: quiet 20 ms windows are turned down (smoothly) */
function gateBuf(buf) {
  const w = Math.max(1, Math.floor(buf.sampleRate * 0.02));
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c), n = Math.ceil(d.length / w), rms = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; const a = i * w, b = Math.min(d.length, a + w); for (let j = a; j < b; j++) s += d[j] * d[j]; rms[i] = Math.sqrt(s / Math.max(1, b - a)); }
    const sorted = Array.from(rms).sort((x, y) => x - y), floor = sorted[Math.floor(n * 0.1)] || 0, thr = Math.max(floor * 2.5, 0.004);
    let g = 1;
    for (let i = 0; i < n; i++) { const t = rms[i] < thr ? 0.12 : 1; g += (t - g) * (t > g ? 0.6 : 0.25); const a = i * w, b = Math.min(d.length, a + w); for (let j = a; j < b; j++) d[j] *= g; }
  }
}
async function renderFx(buf, kind) {
  const ch = buf.numberOfChannels, rate = buf.sampleRate;
  const mul = kind === "chipmunk" ? 1.45 : kind === "deep" ? 0.78 : 1, tail = kind === "echo" ? 1.6 : 0;
  const oc = new OfflineAudioContext(ch, Math.ceil(buf.length / mul + tail * rate), rate);
  const src = oc.createBufferSource(); src.buffer = buf; src.playbackRate.value = mul;
  let node = src; const chain = n => { node.connect(n); node = n; return n; };
  const bq = (type, f) => { const b = oc.createBiquadFilter(); b.type = type; b.frequency.value = f; return b; };
  if (kind === "enhance") { chain(bq("highpass", 90)); const cp = oc.createDynamicsCompressor(); cp.threshold.value = -32; cp.ratio.value = 4; chain(cp); }
  if (kind === "telephone") { chain(bq("highpass", 300)); chain(bq("lowpass", 3400)); const g = oc.createGain(); g.gain.value = 1.6; chain(g); }
  if (kind === "robot") { const g = oc.createGain(); g.gain.value = 0; const o = oc.createOscillator(); o.type = "sine"; o.frequency.value = 45; o.connect(g.gain); o.start(); chain(g); }
  if (kind === "echo") {
    const out = oc.createGain(), d = oc.createDelay(1), fb = oc.createGain(); d.delayTime.value = 0.28; fb.gain.value = 0.45;
    src.connect(out); src.connect(d); d.connect(fb); fb.connect(d); d.connect(out); node = out;
  }
  node.connect(oc.destination); src.start();
  const r = await oc.startRendering();
  if (kind === "enhance") { gateBuf(r); normalizeBuf(r, 0.95); } else if (peakOf(r) > 0.98 || kind === "telephone" || kind === "robot") normalizeBuf(r, 0.92);
  return r;
}
