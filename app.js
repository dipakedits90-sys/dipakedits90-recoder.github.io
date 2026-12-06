"use strict";
/* DIPAK Recorder - views and logic */
const app = $("#app");
const S = { recs: [], q: "", showSearch: false, chip: "all", edit: false, sel: new Set(), collapsed: new Set() };
let mini = null, player = null, REC = null, guarding = false;

/* ---------- boot ---------- */
(async function boot() {
  Settings.load(); applyTheme();
  try { await DB.open(); } catch (e) {
    app.innerHTML = '<div class="empty"><h2>Storage is unavailable</h2><p>This browser blocked local storage (private mode?). Recordings cannot be saved here.</p></div>'; return;
  }
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) { }
  await purgeTrash();
  window.addEventListener("hashchange", route);
  window.addEventListener("beforeunload", e => { if (REC) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("visibilitychange", () => { if (REC && !document.hidden) wakeOn(); });
  if ("serviceWorker" in navigator && location.protocol.indexOf("http") === 0) navigator.serviceWorker.register("sw.js").catch(() => { });
  route();
})();

function applyTheme() { document.documentElement.dataset.theme = Settings.get("theme"); }
function go(h) { if (location.hash === h) route(); else location.hash = h; }
function vib(n = 25) { if (Settings.get("vibrate") && navigator.vibrate) try { navigator.vibrate(n); } catch (e) { } }

async function route() {
  const h = location.hash || "#/";
  if (REC && !h.startsWith("#/rec")) { guardLeave(h); return; }
  cleanup();
  window.scrollTo(0, 0);
  if (h.startsWith("#/rec")) return viewRec();
  if (h.startsWith("#/play/")) return viewPlay(decodeURIComponent(h.slice(7)));
  if (h === "#/settings") return viewSettings();
  if (h === "#/trash") return viewTrash();
  if (h === "#/about") return viewDoc("about");
  if (h === "#/privacy") return viewDoc("privacy");
  return viewLib();
}
function cleanup() {
  if (mini) { try { mini.audio.pause(); URL.revokeObjectURL(mini.audio.src); } catch (e) { } mini = null; }
  lyAbort();
  if (player) { try { player.audio.pause(); URL.revokeObjectURL(player.audio.src); } catch (e) { } cancelAnimationFrame(player.raf); player = null; }
}
async function purgeTrash() {
  const days = +Settings.get("trashDays") || 30, lim = Date.now() - days * 864e5;
  for (const r of await DB.all()) if (r.deleted && r.deletedAt && r.deletedAt < lim) await DB.remove(r.id);
}
async function loadRecs() { S.recs = await DB.all(); }

/* ---------- audio element helper (fixes unknown WebM duration) ---------- */
async function makeAudio(blob) {
  const a = new Audio(); a.preload = "auto"; a.src = URL.createObjectURL(blob);
  await new Promise(r => { const t = setTimeout(r, 3000); a.onloadedmetadata = () => { clearTimeout(t); r(); }; a.onerror = () => { clearTimeout(t); r(); }; });
  if (a.duration === Infinity) {
    await new Promise(r => { const t = setTimeout(r, 2000); const f = () => { a.removeEventListener("timeupdate", f); a.currentTime = 0; clearTimeout(t); r(); }; a.addEventListener("timeupdate", f); a.currentTime = 1e101; });
  }
  return a;
}
async function saveNew(o) {
  const rec = Object.assign({ id: uid(), name: "Recording", mode: "standard", createdAt: Date.now(), duration: 0, size: 0, mime: "audio/wav", ext: "wav", starred: false, deleted: false, markers: [], notes: "", peaks: [] }, o.rec);
  rec.size = o.blob.size; await DB.put(rec, o.blob); return rec;
}

/* =====================================================================
   LIBRARY
   ===================================================================== */
function visible() {
  let a = S.recs.filter(r => !r.deleted);
  if (S.chip === "starred") a = a.filter(r => r.starred);
  else if (S.chip !== "all") a = a.filter(r => r.mode === S.chip);
  const q = S.q.trim().toLowerCase();
  if (q) a = a.filter(r => (r.name || "").toLowerCase().includes(q) || (r.notes || "").toLowerCase().includes(q) || (r.markers || []).some(m => (m.text || "").toLowerCase().includes(q)));
  const s = Settings.get("sort");
  const cmp = { newest: (x, y) => y.createdAt - x.createdAt, oldest: (x, y) => x.createdAt - y.createdAt, name: (x, y) => (x.name || "").localeCompare(y.name || ""), longest: (x, y) => y.duration - x.duration, largest: (x, y) => y.size - x.size }[s] || ((x, y) => y.createdAt - x.createdAt);
  return a.sort(cmp);
}
async function viewLib() {
  await loadRecs();
  S.edit = false; S.sel.clear();
  app.innerHTML = '<div class="top"><h1>Recorder</h1><button class="ib" data-act="search" aria-label="Search">' + icon("search") + '</button><button class="ib" data-act="menu" aria-label="More">' + icon("more") + '</button></div>' +
    '<div class="sub" id="cnt"></div><div id="srch"></div><div class="chips" id="chips"></div><div id="list"></div><div id="bar"></div>';
  app.onclick = libClick; renderSearch(); renderChips(); renderList(); renderBar();
}
function renderSearch() {
  $("#srch").innerHTML = S.showSearch ? '<div class="search">' + icon("search") + '<input id="q" placeholder="Search recordings" value="' + esc(S.q) + '"></div>' : "";
  const q = $("#q"); if (q) { q.oninput = () => { S.q = q.value; renderList(); }; q.focus(); }
}
function renderChips() {
  const modes = [...new Set(S.recs.filter(r => !r.deleted).map(r => r.mode))].filter(m => MODES[m]);
  const chips = [["all", "All"], ["starred", "Starred"]].concat(modes.map(m => [m, MODES[m].n]));
  $("#chips").innerHTML = chips.map(c => '<button class="chip ' + (S.chip === c[0] ? "on" : "") + '" data-act="chip" data-v="' + c[0] + '">' + esc(c[1]) + '</button>').join("");
}
function rowHtml(r) {
  const sel = S.sel.has(r.id);
  return '<div class="row" data-id="' + r.id + '">' +
    (S.edit ? '<div class="cb ' + (sel ? "on" : "") + '">' + (sel ? icon("check") : "") + '</div>' : '<button class="pbtn" data-act="play" aria-label="Play">' + icon("play") + '</button>') +
    '<div class="meta"><div class="nm">' + esc(r.name) + '</div><div class="dt">' + esc(fmtDate(r.createdAt)) + ' · ' + fmtDur(r.duration) + '</div></div>' +
    (r.starred ? '<span class="st">' + icon("star").replace('<path ', '<path fill="currentColor" ') + '</span>' : "") + '<div class="prog"></div></div>';
}
function renderList() {
  const items = visible(), list = $("#list"); if (!list) return;
  $("#cnt").textContent = items.length + (items.length === 1 ? " recording" : " recordings");
  if (!items.length) {
    list.innerHTML = '<div class="empty"><div class="big">' + icon("mic") + '</div><h3>' + (S.q || S.chip !== "all" ? "Nothing found" : "No recordings yet") + '</h3><p>' + (S.q || S.chip !== "all" ? "Try another search or filter." : "Tap the red button to start recording.") + '</p></div>'; return;
  }
  const g = {}; items.forEach(r => (g[groupOf(r.createdAt)] = g[groupOf(r.createdAt)] || []).push(r));
  let h = "";
  GROUP_ORDER.forEach(n => { if (!g[n]) return; const c = S.collapsed.has(n); h += '<button class="grp ' + (c ? "col" : "") + '" data-act="grp" data-g="' + n + '"><span>' + n + '</span>' + icon("chev") + '</button>'; if (!c) h += g[n].map(rowHtml).join(""); });
  if (S.edit) h = '<button class="grp" data-act="eall"><span>' + (S.sel.size === items.length ? "Deselect all" : "Select all") + ' (' + items.length + ')</span></button>' + h;
  list.innerHTML = h;
  if (mini) markPlaying();
}
function renderBar() {
  const b = $("#bar"); if (!b) return;
  if (!S.edit) { b.innerHTML = '<button class="fab" data-act="rec" aria-label="Record">' + icon("mic") + '</button>'; return; }
  const n = S.sel.size, d = n === 0;
  b.innerHTML = '<div class="bar"><button data-act="estar"' + (d ? " disabled" : "") + '>' + icon("star") + 'Star</button><button data-act="emerge"' + (n < 2 ? " disabled" : "") + '>' + icon("merge") + 'Merge</button><button data-act="eshare"' + (d ? " disabled" : "") + '>' + icon("share") + 'Share</button><button data-act="edl"' + (d ? " disabled" : "") + '>' + icon("dl") + 'Download</button><button class="danger" data-act="edel"' + (d ? " disabled" : "") + '>' + icon("trash") + 'Delete</button></div>';
  $("#cnt").textContent = n ? n + " selected" : "Select recordings";
}
async function libClick(e) {
  const el = e.target.closest("[data-act]"), row = e.target.closest(".row");
  const act = el && el.dataset.act;
  if (act === "search") { S.showSearch = !S.showSearch; if (!S.showSearch) { S.q = ""; renderList(); } renderSearch(); return; }
  if (act === "chip") { S.chip = el.dataset.v; renderChips(); renderList(); return; }
  if (act === "grp") { const g = el.dataset.g; S.collapsed.has(g) ? S.collapsed.delete(g) : S.collapsed.add(g); renderList(); return; }
  if (act === "rec") return go("#/rec");
  if (act === "menu") return libMenu();
  if (act === "play" && row) return toggleMini(row.dataset.id);
  if (S.edit && !act && row) { const id = row.dataset.id; S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); renderList(); renderBar(); return; }
  if (!act && row && e.target.closest(".meta,.row")) return go("#/play/" + row.dataset.id);
  if (act && act[0] === "e") return editAction(act);
}
async function libMenu() {
  if (S.edit) { S.edit = false; S.sel.clear(); renderList(); renderBar(); return; }
  const v = await sheet("", [{ t: "Edit", v: "edit" }, { t: "Delete all recordings", v: "delall", cls: "danger" }, { t: "Sort by", v: "sort" }, { t: "Recording mode", v: "mode" }, { t: "Trash", v: "trash" }, { t: "Settings", v: "settings" }, { t: "About", v: "about" }]);
  if (v === "edit") { S.edit = true; renderList(); renderBar(); }
  else if (v === "delall") { const all = S.recs.filter(r => !r.deleted); if (!all.length) return toast("There are no recordings to delete."); await deleteFlow(all); }
  else if (v === "sort") pickSort();
  else if (v === "mode") pickMode();
  else if (v) go("#/" + v);
}
async function pickSort() {
  const cur = Settings.get("sort");
  const v = await sheet("Sort by", [["newest", "Newest first"], ["oldest", "Oldest first"], ["name", "Name"], ["longest", "Longest"], ["largest", "Largest file"]].map(x => ({ t: x[1], v: x[0], on: cur === x[0] })));
  if (v) { Settings.set("sort", v); renderList(); }
}
async function pickMode() {
  const cur = Settings.get("mode");
  const v = await sheet("Recording mode", Object.keys(MODES).map(k => ({ t: MODES[k].n, v: k, on: cur === k })));
  if (v) { Settings.applyMode(v); toast(MODES[v].n + " mode selected"); }
}
async function selRecs() { const out = []; for (const id of S.sel) { const r = S.recs.find(x => x.id === id); if (r) out.push(r); } return out; }
async function editAction(act) {
  if (act === "eall") { const vis = visible(); if (S.sel.size === vis.length) S.sel.clear(); else vis.forEach(r => S.sel.add(r.id)); renderList(); renderBar(); return; }
  const list = await selRecs(); if (!list.length) return;
  if (act === "estar") {
    const all = list.every(r => r.starred);
    for (const r of list) await DB.patch(r.id, { starred: !all });
    toast(all ? "Removed from starred" : "Starred"); await loadRecs(); renderList(); renderChips();
  } else if (act === "edel") {
    await deleteFlow(list);
  } else if (act === "edl") {
    for (const r of list) await downloadRec(r);
  } else if (act === "eshare") {
    await shareRecs(list);
  } else if (act === "emerge") {
    await mergeRecs(list);
  }
}
async function deleteFlow(list) {
  let how = "trash";
  if (Settings.get("confirmDelete")) {
    how = await ask({ title: "Delete " + list.length + " recording" + (list.length === 1 ? "" : "s") + "?", msg: "Move to Trash to restore later, or delete forever.", buttons: [{ t: "Cancel", v: null }, { t: "Move to Trash", v: "trash" }, { t: "Delete forever", v: "forever", cls: "danger" }] });
    if (!how) return;
  }
  for (const r of list) { if (how === "forever") await DB.remove(r.id); else await DB.patch(r.id, { deleted: true, deletedAt: Date.now() }); }
  S.sel.clear(); S.edit = false; await loadRecs(); renderList(); renderBar(); renderChips(); toast(how === "forever" ? "Deleted forever" : "Moved to Trash");
}
async function downloadRec(r) {
  const b = await DB.blob(r.id); if (!b) return toast("File not found");
  const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = safeName(r.name) + "." + (r.ext || "webm");
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const safeName = n => (n || "recording").replace(/[\\/:*?"<>|]+/g, "_");
async function shareRecs(list) {
  const files = [];
  for (const r of list) { const b = await DB.blob(r.id); if (b) files.push(new File([b], safeName(r.name) + "." + (r.ext || "webm"), { type: r.mime || b.type })); }
  if (navigator.canShare && navigator.canShare({ files })) { try { await navigator.share({ files }); } catch (e) { } }
  else toast("Sharing is not supported in this browser. Use Download instead.", 3500);
}
async function mergeRecs(list) {
  toast("Merging…", 8000);
  try {
    list = list.slice().sort((a, b) => a.createdAt - b.createdAt);
    const bufs = []; for (const r of list) { const b = await DB.blob(r.id); bufs.push(await decodeBlob(b)); }
    const out = concatBuffers(bufs), blob = encodeWav(out);
    const rec = await saveNew({ blob, rec: { name: "Merged recording " + new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" }), mode: list[0].mode, duration: out.duration, peaks: computePeaks(out) } });
    S.edit = false; S.sel.clear(); await loadRecs(); renderList(); renderBar(); renderChips(); toast("Merged into “" + rec.name + "”");
  } catch (e) { toast("Could not merge these recordings."); }
}
/* inline mini player in library rows */
async function toggleMini(id) {
  if (mini && mini.id === id) { mini.audio.paused ? mini.audio.play() : mini.audio.pause(); return markPlaying(); }
  if (mini) { try { mini.audio.pause(); URL.revokeObjectURL(mini.audio.src); } catch (e) { } mini = null; }
  const b = await DB.blob(id); if (!b) return toast("File not found");
  const r = S.recs.find(x => x.id === id), a = await makeAudio(b);
  mini = { id, audio: a, dur: r ? r.duration : a.duration };
  a.ontimeupdate = () => { const p = $('.row[data-id="' + id + '"] .prog'); if (p) p.style.width = Math.min(100, a.currentTime / (mini.dur || a.duration || 1) * 100) + "%"; };
  a.onended = a.onpause = () => markPlaying();
  a.onplay = () => markPlaying();
  try { await a.play(); } catch (e) { toast("Playback was blocked."); }
  markPlaying();
}
function markPlaying() {
  $$(".row").forEach(r => {
    const on = mini && r.dataset.id === mini.id && !mini.audio.paused;
    r.classList.toggle("playing", !!on);
    const b = $(".pbtn", r); if (b) b.innerHTML = icon(on ? "pause" : "play");
    if (!(mini && r.dataset.id === mini.id)) { const p = $(".prog", r); if (p) p.style.width = "0"; }
  });
}

/* =====================================================================
   RECORDING
   ===================================================================== */
function viewRec() {
  const mode = Settings.get("mode");
  app.onclick = recClick;
  app.innerHTML = '<div class="recwrap"><div class="rechead"><button class="ib" data-act="back" aria-label="Back">' + icon("back") + '</button><span id="rmode">' + esc(MODES[mode].n) + ' mode</span><span style="width:44px"></span></div>' +
    '<div class="recname" id="rname">' + esc(REC ? REC.name : "") + '</div><div class="clock" id="clock">00:00<small>.00</small></div><div class="state" id="rstate"></div>' +
    '<canvas class="tl" id="tl"></canvas>' +
    '<div class="tools"><button data-act="text">' + icon("text") + 'Note</button><button data-act="photo">' + icon("cam") + 'Photo</button><button data-act="script">' + icon("script") + 'Script</button><button data-act="flag">' + icon("flag") + 'Flag</button></div><div id="clips"></div>' +
    '<div class="recrow"><button class="rb" data-act="discard" aria-label="Discard">' + icon("close") + '</button><button class="rb big" id="ppb" data-act="pause" aria-label="Pause">' + icon("pause") + '</button><button class="rb" data-act="stop" aria-label="Stop and save">' + icon("stop") + '</button></div>' +
    '<input type="file" id="photoIn" accept="image/*" capture="environment" hidden></div>';
  $("#photoIn").onchange = addPhoto;
  if (!REC) startRec(); else { paintRec(); }
  tpRender(); renderClips();
}
/* teleprompter: your script scrolls while you record */
const TP = { open: false, edit: false, size: 26, speed: 2, pos: 0 }, TP_SPEEDS = [0, 12, 24, 38, 56, 80];
function tpRender() {
  let box = $("#tp");
  if (!TP.open) { if (box) box.remove(); return; }
  if (!box) { box = document.createElement("div"); box.id = "tp"; box.className = "tp"; $(".tools").after(box); }
  const txt = LS.get("rec_script", ""); TP.pos = 0;
  if (TP.edit || !txt.trim()) box.innerHTML = '<textarea class="inp" id="tpText" placeholder="Type or paste your script here">' + esc(txt) + '</textarea><div class="two" style="margin-top:6px"><button class="btn ghost" data-act="tp_close">Hide</button><button class="btn" data-act="tp_done">Start reading</button></div>';
  else box.innerHTML = '<div class="tpview" id="tpView" style="font-size:' + TP.size + 'px">' + esc(txt).replace(/\n/g, "<br>") + '<div style="height:120px"></div></div><div class="tpbar"><button data-act="tp_smaller">A−</button><button data-act="tp_bigger">A+</button><button data-act="tp_slower">Slower</button><button data-act="tp_faster">Faster</button><button data-act="tp_edit">Edit</button><button data-act="tp_close">Hide</button></div>';
}
function tpAct(a) {
  if (a === "script") { TP.open = !TP.open; TP.edit = false; return tpRender(); }
  if (a === "tp_close") { TP.open = false; return tpRender(); }
  if (a === "tp_done") { const t = $("#tpText"); if (t) LS.set("rec_script", t.value); TP.edit = false; return tpRender(); }
  if (a === "tp_edit") { TP.edit = true; return tpRender(); }
  if (a === "tp_bigger") TP.size = Math.min(48, TP.size + 4);
  if (a === "tp_smaller") TP.size = Math.max(16, TP.size - 4);
  if (a === "tp_faster") TP.speed = Math.min(5, TP.speed + 1);
  if (a === "tp_slower") TP.speed = Math.max(1, TP.speed - 1);
  const v = $("#tpView"); if (v) v.style.fontSize = TP.size + "px";
}
function tpTick(dt) { const v = $("#tpView"); if (v && REC && !REC.paused) { TP.pos += TP_SPEEDS[TP.speed] * dt; v.scrollTop = TP.pos; TP.pos = Math.min(TP.pos, Math.max(0, v.scrollHeight - v.clientHeight)); } }
async function recClick(e) {
  const el = e.target.closest("[data-act]"); if (!el) return;
  const a = el.dataset.act;
  if (a === "script" || a.startsWith("tp_")) return tpAct(a);
  if (a === "retry") return startRec();
  if (a === "back") { if (REC) return guardLeave("#/"); return go("#/"); }
  if (!REC) return;
  if (a === "pause") return togglePause();
  if (a === "clip_del") { if (REC.paused) deleteClip(el.dataset.id); return; }
  if (a === "clip_play") {
    if (!REC.paused) return; const c = REC.clips.find(x => x.id === el.dataset.id); if (!c) return;
    if (REC.pa && REC.pa.dataset.id === c.id && !REC.pa.paused) return stopClipAudio();
    stopClipAudio(); const au = new Audio(URL.createObjectURL(c.blob)); au.dataset.id = c.id; REC.pa = au; au.onended = () => stopClipAudio(); au.play().catch(() => toast("Could not play this clip.")); return;
  }
  if (a === "stop") { const rec = await stopRec(true); go("#/"); toast(rec ? "Saved “" + rec.name + "”" : "Nothing was recorded, so nothing was saved."); return; }
  if (a === "discard") { if (await confirmBox("Discard this recording?", "The audio recorded so far will be deleted.", "Discard")) { await stopRec(false); go("#/"); } return; }
  if (a === "flag") { addMarker({ type: "flag", text: "" }); toast("Flag added at " + fmtClock(elapsed())); return; }
  if (a === "text") { const v = await ask({ title: "Add a text note", input: "", placeholder: "Note at " + fmtClock(elapsed()), buttons: [{ t: "Cancel", v: null }, { t: "Add", v: true, cls: "danger" }] }); if (v) addMarker({ type: "text", text: v }); return; }
  if (a === "photo") return $("#photoIn").click();
}
function elapsed() {
  if (!REC) return 0;
  const end = REC.paused ? REC.pauseStart : performance.now();
  return Math.max(0, (end - REC.t0 - REC.pausedTotal) / 1000);
}
function addMarker(m) { if (!REC) return; m.t = +elapsed().toFixed(2); REC.markers.push(m); vib(20); }
async function addPhoto() {
  const f = $("#photoIn").files[0]; if (!f || !REC) return;
  const t = elapsed();
  try {
    const img = new Image(); img.src = URL.createObjectURL(f); await img.decode();
    const k = Math.min(1, 640 / Math.max(img.width, img.height)), c = document.createElement("canvas");
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    REC.markers.push({ type: "photo", t: +t.toFixed(2), text: "", photo: c.toDataURL("image/jpeg", 0.7) }); toast("Photo added");
  } catch (e) { toast("Could not read that photo."); }
  $("#photoIn").value = "";
}
async function startRec() {
  const cd = +Settings.get("countdown");
  if (cd > 0) {
    const d = document.createElement("div"); d.className = "cd"; document.body.appendChild(d);
    for (let i = cd; i > 0; i--) { d.textContent = i; await new Promise(r => setTimeout(r, 1000)); }
    d.remove();
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) return recError("This browser cannot record audio. Open the app in Chrome, Edge, Firefox or Safari over HTTPS.");
  const aud = { noiseSuppression: !!Settings.get("noise"), echoCancellation: !!Settings.get("echo"), autoGainControl: !!Settings.get("agc"), channelCount: Settings.get("stereo") ? 2 : 1 };
  if (Settings.get("deviceId")) aud.deviceId = { ideal: Settings.get("deviceId") };
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: aud }); }
  catch (e) { return recError(e && e.name === "NotAllowedError" ? "Microphone permission was denied. Allow microphone access for this site in your browser settings, then try again." : e && e.name === "NotFoundError" ? "No microphone was found on this device." : "Could not start the microphone: " + (e && e.message || e)); }
  const mode = Settings.get("mode"), mime = pickMime(Settings.get("format"));
  const ctx = audioCtx(); try { await ctx.resume(); } catch (e) { }
  const src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser(); an.fftSize = 1024; src.connect(an);
  let mr; try { mr = new MediaRecorder(stream, mime ? { mimeType: mime } : {}); }
  catch (e) { stream.getTracks().forEach(t => t.stop()); return recError("Could not start the recorder: " + e.message); }
  REC = { stream, an, src, clips: [], cur: null, t0: performance.now(), paused: false, pausedTotal: 0, pauseStart: 0, peaks: [], markers: [], mode, mime: mr.mimeType || mime || "audio/webm", name: Settings.nextName(mode), silence: {}, lvl: 0 };
  startClip(); wakeOn(); vib(40);
  const buf = new Uint8Array(an.fftSize);
  REC.timer = setInterval(() => {
    if (!REC || REC.paused) return;
    an.getByteTimeDomainData(buf); let m = 0; for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i] - 128) / 128; if (v > m) m = v; }
    REC.lvl = m; REC.peaks.push(+m.toFixed(3));
    if (silenceCheck(m, performance.now(), REC.silence, 0.02, +Settings.get("silenceSec"))) { autoStop("Stopped after " + Settings.get("silenceSec") + " seconds of silence."); }
    const mx = +Settings.get("maxMinutes"); if (mx > 0 && elapsed() >= mx * 60) autoStop("Reached the " + mx + " minute limit.");
  }, 50);
  const nm = $("#rname"); if (nm) nm.textContent = REC.name;
  REC.raf = requestAnimationFrame(paintRec);
}
async function autoStop(msg) {
  if (!REC || REC.stopping) return;
  const rec = await stopRec(true); if (rec) { toast(msg + " Saved.", 4000); if ((location.hash || "").startsWith("#/rec")) go("#/"); }
}
function recError(msg) {
  const w = $(".recwrap"); if (!w) return;
  $("#clock").style.display = "none"; $("#tl").style.display = "none"; $(".tools").style.display = "none"; $(".recrow").style.display = "none";
  const d = document.createElement("div"); d.className = "err"; d.innerHTML = '<h3>Cannot record</h3><p>' + esc(msg) + '</p><div class="two"><button class="btn ghost" data-act="back">Back</button><button class="btn" data-act="retry">Try again</button></div>';
  w.appendChild(d);
}
/* a recording is a list of clips: every pause closes a clip, every resume starts a new one */
function startClip() {
  const R = REC, opt = Object.assign(R.mime ? { mimeType: R.mime } : {}, Settings.get("bitrate") ? { audioBitsPerSecond: +Settings.get("bitrate") } : {});
  let mr; try { mr = new MediaRecorder(R.stream, opt); } catch (e) { mr = new MediaRecorder(R.stream); }
  const chunks = []; mr.ondataavailable = ev => { if (ev.data && ev.data.size) chunks.push(ev.data); };
  R.cur = { mr, chunks, start: elapsed(), pk0: R.peaks.length }; mr.start(1000);
}
function endClip() {
  const R = REC, c = R && R.cur; if (!c) return Promise.resolve(); R.cur = null; c.endT = elapsed();
  return new Promise(res => {
    c.mr.onstop = () => { const blob = new Blob(c.chunks, { type: R.mime }); if (blob.size) R.clips.push({ id: uid(), blob, start: c.start, end: c.endT, dur: Math.max(0.05, c.endT - c.start), pk0: c.pk0, pk1: R.peaks.length }); res(); };
    try { c.mr.state !== "inactive" ? c.mr.stop() : res(); } catch (e) { res(); }
  });
}
async function togglePause() {
  if (!REC || REC.busy) return; REC.busy = true;
  if (REC.paused) { REC.pausedTotal += performance.now() - REC.pauseStart; REC.paused = false; REC.silence = {}; stopClipAudio(); startClip(); }
  else { REC.paused = true; REC.pauseStart = performance.now(); await endClip(); }
  REC.busy = false; vib(20); paintRec(); renderClips();
}
function stopClipAudio() { if (REC && REC.pa) { try { REC.pa.pause(); URL.revokeObjectURL(REC.pa.src); } catch (e) { } REC.pa = null; } }
function renderClips() {
  const box = $("#clips"); if (!box || !REC) return; const cs = REC.clips;
  if (!cs.length) { box.innerHTML = ""; return; }
  const off = REC.paused ? "" : " disabled";
  box.innerHTML = '<div class="h" style="margin:8px 4px 6px">Clips (' + cs.length + ')</div>' + cs.map((c, i) => '<div class="clip"><span>Clip ' + (i + 1) + ' · ' + fmtDur(c.dur) + '</span><button class="pill" data-act="clip_play" data-id="' + c.id + '"' + off + '>Play</button><button class="pill" data-act="clip_del" data-id="' + c.id + '"' + off + '>Delete</button></div>').join("") +
    (REC.paused ? "" : '<div class="lytip">Pause to listen to a clip or delete a bad one.</div>');
}
function deleteClip(id) {
  const i = REC.clips.findIndex(c => c.id === id); if (i < 0) return; const c = REC.clips[i], len = c.dur, n = c.pk1 - c.pk0;
  REC.clips.splice(i, 1);
  REC.markers = REC.markers.filter(m => !(m.t >= c.start && m.t <= c.end)).map(m => m.t > c.end ? Object.assign({}, m, { t: +(m.t - len).toFixed(2) }) : m);
  REC.peaks.splice(c.pk0, n);
  REC.clips.forEach((x, j) => { if (j >= i) { x.start -= len; x.end -= len; x.pk0 -= n; x.pk1 -= n; } });
  REC.pausedTotal += len * 1000; stopClipAudio(); vib(20); toast("Clip deleted"); renderClips(); paintRec();
}
function paintRec() {
  if (!REC) return;
  cancelAnimationFrame(REC.raf);
  const now = performance.now(), dt = Math.min(0.2, (now - (REC.lastP || now)) / 1000); REC.lastP = now; tpTick(dt);
  const t = elapsed(), c = $("#clock");
  if (c) { const s = fmtClock(t, true).split("."); c.innerHTML = s[0] + "<small>." + s[1] + "</small>"; }
  const st = $("#rstate"); if (st) { st.className = "state" + (REC.paused ? " pz" : ""); st.innerHTML = '<span class="dot' + (REC.paused ? " pz" : "") + '"></span>' + (REC.paused ? "Paused" : "Recording"); }
  const pb = $("#ppb"); if (pb) { pb.className = "rb big" + (REC.paused ? " pz" : ""); pb.innerHTML = icon(REC.paused ? "mic" : "pause"); pb.setAttribute("aria-label", REC.paused ? "Resume" : "Pause"); }
  drawTimeline();
  REC.raf = requestAnimationFrame(paintRec);
}
function drawTimeline() {
  const cv = $("#tl"); if (!cv || !REC) return;
  const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const step = 5, px = Math.round(w * 0.6), n = REC.peaks.length, mid = h / 2;
  g.fillStyle = "#ef3a2d";
  for (let i = n - 1; i >= 0; i--) {
    const x = px - (n - 1 - i) * step; if (x < -4) break;
    const bh = Math.max(2, REC.peaks[i] * (h - 20)); g.globalAlpha = 0.85; g.fillRect(x, mid - bh / 2, 3, bh);
  }
  g.globalAlpha = 1;
  REC.markers.forEach(m => { const idx = m.t / 0.05, x = px - (n - 1 - idx) * step; if (x < 0 || x > w) return; g.fillStyle = "#ffcf33"; g.fillRect(x, 0, 2, h); g.fillRect(x, 0, 10, 8); });
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--tx") || "#fff"; g.fillRect(px + 3, 0, 2, h);
}
let wakeLock = null;
async function wakeOn() { try { if (Settings.get("wake") && navigator.wakeLock && REC && !wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.onrelease = () => { wakeLock = null; }; } } catch (e) { } }
function wakeOff() { try { wakeLock && wakeLock.release(); } catch (e) { } wakeLock = null; }
async function guardLeave(want) {
  if (guarding) return; guarding = true;
  if (!(location.hash || "").startsWith("#/rec")) history.replaceState(null, "", "#/rec");
  const v = await ask({ title: "Recording in progress", msg: "What do you want to do with this recording?", locked: true, buttons: [{ t: "Keep recording", v: "keep" }, { t: "Discard", v: "discard", cls: "danger" }, { t: "Save", v: "save", cls: "danger" }] });
  guarding = false;
  if (v === "save") { const r = await stopRec(true); if (r) toast("Saved “" + r.name + "”"); go(want.startsWith("#/rec") ? "#/" : want); }
  else if (v === "discard") { await stopRec(false); go(want.startsWith("#/rec") ? "#/" : want); }
  else route();
}
async function stopRec(save) {
  const R = REC; if (!R || R.stopping) return null; R.stopping = true;
  clearInterval(R.timer); cancelAnimationFrame(R.raf); stopClipAudio();
  if (!R.paused) { R.paused = true; R.pauseStart = performance.now(); }
  await endClip();
  try { R.src.disconnect(); } catch (e) { } R.stream.getTracks().forEach(t => t.stop());
  REC = null; wakeOff(); vib(40);
  if (!save || !R.clips.length) return null;
  let blob, mime = R.mime.split(";")[0], ext = extOf(mime), peaks = resamplePeaks(R.peaks), dur = R.clips.reduce((n, c) => n + c.dur, 0);
  if (R.clips.length === 1 && Settings.get("format") !== "wav") blob = R.clips[0].blob;
  else {
    try { const bufs = []; for (const c of R.clips) bufs.push(await decodeBlob(c.blob)); const out = concatBuffers(bufs); blob = encodeWav(out); mime = "audio/wav"; ext = "wav"; peaks = computePeaks(out); dur = out.duration; }
    catch (e) { blob = R.clips[0].blob; dur = R.clips[0].dur; toast("Could not join the clips. Saved the first clip only.", 4000); }
  }
  return await saveNew({ blob, rec: { name: R.name, mode: R.mode, duration: dur, mime, ext, markers: R.markers, peaks } });
}

/* =====================================================================
   PLAYER
   ===================================================================== */
async function viewPlay(id) {
  let r = await DB.get(id);
  if (!r) { app.innerHTML = '<div class="empty"><h3>Recording not found</h3><p><button class="btn" onclick="go(\'#/\')">Back to library</button></p></div>'; return; }
  const blob = await DB.blob(id);
  if (!blob) { toast("Audio data is missing."); return go("#/"); }
  const a = await makeAudio(blob);
  const dur = r.duration || (isFinite(a.duration) ? a.duration : 0);
  a.playbackRate = +Settings.get("speed") || 1;
  player = { id, audio: a, r, dur, loop: false, raf: 0 };
  if (!r.peaks || !r.peaks.length) { try { const buf = await decodeBlob(blob); r = await DB.patch(id, { peaks: computePeaks(buf) }); player.r = r; } catch (e) { } }
  const sk = +Settings.get("skip") || 10;
  app.innerHTML = '<div class="top"><button class="ib" data-act="back">' + icon("back") + '</button><h2 id="ptitle">' + esc(r.name) + '</h2><button class="ib ' + (r.starred ? "on" : "") + '" id="starB" data-act="star" aria-label="Star">' + icon("star") + '</button><button class="ib" data-act="menu">' + icon("more") + '</button></div>' +
    '<div class="sub">' + esc(fmtDate(r.createdAt)) + ' · ' + esc(MODES[r.mode] ? MODES[r.mode].n : "Standard") + ' · ' + fmtSize(r.size) + ' · ' + esc((r.ext || "").toUpperCase()) + '</div>' +
    '<div class="wavebox"><canvas class="wv" id="wv"></canvas><div class="times"><span id="cur">00:00</span><span id="tot">' + fmtDur(dur) + '</span></div></div>' +
    '<div class="ctl"><button class="sk" data-act="rew" aria-label="Back ' + sk + ' seconds">' + icon("rew") + sk + 's</button><button class="pp" id="pp" data-act="pp" aria-label="Play">' + icon("play") + '</button><button class="sk" data-act="fwd" aria-label="Forward ' + sk + ' seconds">' + icon("fwd") + sk + 's</button></div>' +
    '<div class="sec2"><button class="pill" id="spd" data-act="spd">' + a.playbackRate + 'x</button><button class="pill" id="lp" data-act="loop">' + icon("loop") + 'Loop</button><button class="pill" data-act="mark">' + icon("flag") + 'Add flag</button><button class="pill" data-act="trim">' + icon("cut") + 'Trim</button><button class="pill" data-act="fx">' + icon("wand") + 'Voice effects</button><button class="pill" data-act="layers">' + icon("layers") + 'Layers</button></div><div id="layerBox"></div>' +
    '<div id="trimBox"></div><div class="card"><div class="h">Markers</div><div id="mks"></div></div>' +
    '<div class="card"><div class="h">Notes</div><textarea class="inp" id="notes" placeholder="Add notes about this recording">' + esc(r.notes || "") + '</textarea></div>';
  $("#notes").onchange = async () => { await DB.patch(id, { notes: $("#notes").value }); toast("Notes saved"); };
  app.onclick = playClick;
  const cv = $("#wv");
  const seekAt = ev => { const rc = cv.getBoundingClientRect(), p = Math.max(0, Math.min(1, (ev.clientX - rc.left) / rc.width)); a.currentTime = p * player.dur; drawWave(); };
  let drag = false; cv.onpointerdown = ev => { drag = true; cv.setPointerCapture(ev.pointerId); seekAt(ev); }; cv.onpointermove = ev => { if (drag) seekAt(ev); }; cv.onpointerup = () => { drag = false; };
  a.onplay = a.onpause = a.onended = () => { const pp = $("#pp"); if (pp) pp.innerHTML = icon(a.paused ? "play" : "pause"); };
  a.onended = () => { if (player && player.loop) { a.currentTime = 0; a.play(); } else { const pp = $("#pp"); if (pp) pp.innerHTML = icon("play"); } };
  renderMarkers(); loopPlayer();
}
function loopPlayer() { if (!player) return; drawWave(); player.raf = requestAnimationFrame(loopPlayer); }
function drawWave() {
  const cv = $("#wv"); if (!cv || !player) return;
  const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  const pk = player.r.peaks && player.r.peaks.length ? player.r.peaks : new Array(120).fill(0.05), n = pk.length, bw = w / n, ct = player.audio.currentTime, frac = player.dur ? ct / player.dur : 0;
  for (let i = 0; i < n; i++) { const bh = Math.max(2, pk[i] * (h - 8)); g.fillStyle = i / n <= frac ? "#ef3a2d" : "#6b6b73"; g.fillRect(i * bw + 0.5, (h - bh) / 2, Math.max(1, bw - 1.5), bh); }
  (player.r.markers || []).forEach(m => { if (!player.dur) return; const x = m.t / player.dur * w; g.fillStyle = "#ffcf33"; g.fillRect(x, 0, 2, h); });
  g.fillStyle = "#fff"; g.fillRect(frac * w - 1, 0, 2, h);
  const c = $("#cur"); if (c) c.textContent = fmtDur(ct);
  if (trimState) paintTrim();
}
function renderMarkers() {
  const ms = (player.r.markers || []).slice().sort((a, b) => a.t - b.t), box = $("#mks");
  if (!ms.length) { box.innerHTML = '<div style="color:var(--mut)">No markers. Add a flag while recording or tap “Add flag”.</div>'; return; }
  box.innerHTML = ms.map((m, i) => '<div class="mk" data-i="' + i + '"><span class="t" data-act="jump" data-t="' + m.t + '">' + fmtClock(m.t) + '</span><span class="x">' + (m.photo ? '<img src="' + m.photo + '" alt="Photo marker">' : "") + (m.type === "flag" && !m.text ? "Flag" : esc(m.text)) + '</span><button class="ib" data-act="medit" data-t="' + m.t + '" aria-label="Edit marker">' + icon("edit") + '</button><button class="ib" data-act="mdel" data-t="' + m.t + '" aria-label="Delete marker">' + icon("close") + '</button></div>').join("");
}
async function playClick(e) {
  const el = e.target.closest("[data-act]"); if (!el || !player) return;
  const a = player.audio, act = el.dataset.act, sk = +Settings.get("skip") || 10;
  if (act === "back") return go("#/");
  if (act === "pp") { a.paused ? a.play().catch(() => { }) : a.pause(); return; }
  if (act === "rew") { a.currentTime = Math.max(0, a.currentTime - sk); return; }
  if (act === "fwd") { a.currentTime = Math.min(player.dur, a.currentTime + sk); return; }
  if (act === "spd") { const L = [0.5, 0.75, 1, 1.25, 1.5, 2], i = (L.indexOf(a.playbackRate) + 1) % L.length; a.playbackRate = L[i]; el.textContent = L[i] + "x"; Settings.set("speed", L[i]); return; }
  if (act === "loop") { player.loop = !player.loop; el.classList.toggle("on", player.loop); return; }
  if (act === "jump") { a.currentTime = +el.dataset.t; a.play().catch(() => { }); return; }
  if (act === "mark") { const m = { type: "flag", text: "", t: +a.currentTime.toFixed(2) }; player.r.markers = (player.r.markers || []).concat(m); await DB.patch(player.id, { markers: player.r.markers }); renderMarkers(); toast("Flag added"); return; }
  if (act === "mdel") { player.r.markers = player.r.markers.filter(m => m.t !== +el.dataset.t); await DB.patch(player.id, { markers: player.r.markers }); renderMarkers(); return; }
  if (act === "medit") { const m = player.r.markers.find(x => x.t === +el.dataset.t); const v = await ask({ title: "Edit marker", input: m.text || "", buttons: [{ t: "Cancel", v: null }, { t: "Save", v: true, cls: "danger" }] }); if (v != null) { m.text = v; if (v && m.type === "flag") m.type = "text"; await DB.patch(player.id, { markers: player.r.markers }); renderMarkers(); } return; }
  if (act === "star") { const s = !player.r.starred; player.r = await DB.patch(player.id, { starred: s }); el.classList.toggle("on", s); toast(s ? "Starred" : "Removed from starred"); return; }
  if (act === "trim") return openTrim();
  if (act === "fx") return openFx();
  if (act === "layers") return openLayers();
  if (act && act.startsWith("ly_")) return layerAct(el, act);
  if (act === "menu") {
    const v = await sheet("", [{ t: "Rename", v: "rename" }, { t: "Trim", v: "trim" }, { t: "Voice effects", v: "fx" }, { t: "Layers (add or delete voice layers)", v: "layers" }, { t: "Download", v: "dl" }, { t: "Share", v: "share" }, { t: "Move to trash", v: "del", cls: "danger" }]);
    if (v === "rename") { const n = await ask({ title: "Rename recording", input: player.r.name, buttons: [{ t: "Cancel", v: null }, { t: "Save", v: true, cls: "danger" }] }); if (n && n.trim()) { player.r = await DB.patch(player.id, { name: n.trim() }); $("#ptitle").textContent = n.trim(); toast("Renamed"); } }
    else if (v === "trim") openTrim();
    else if (v === "fx") openFx();
    else if (v === "layers") openLayers();
    else if (v === "dl") downloadRec(player.r);
    else if (v === "share") shareRecs([player.r]);
    else if (v === "del") { if (!Settings.get("confirmDelete") || await confirmBox("Move to trash?", "You can restore it from Trash for " + Settings.get("trashDays") + " days.", "Move to trash")) { await DB.patch(player.id, { deleted: true, deletedAt: Date.now() }); toast("Moved to Trash"); go("#/"); } }
    return;
  }
  if (act && act.startsWith("t_")) return trimAct(act);
}

/* ---------- voice effects ---------- */
const FX_NAMES = { enhance: "Enhanced", chipmunk: "Chipmunk", deep: "Deep voice", robot: "Robot", echo: "Echo", telephone: "Telephone" };
async function openFx() {
  if (!player) return; player.audio.pause();
  const kind = await sheet("Voice effects", [
    { t: "Enhance voice (reduce background noise, even out volume)", v: "enhance" },
    { t: "Voice changer: Chipmunk", v: "chipmunk" }, { t: "Voice changer: Deep voice", v: "deep" },
    { t: "Voice changer: Robot", v: "robot" }, { t: "Voice changer: Echo", v: "echo" }, { t: "Voice changer: Telephone", v: "telephone" }]);
  if (!kind) return;
  const how = await sheet("Apply " + FX_NAMES[kind], [{ t: "Save as new recording", v: "new" }, { t: "Replace original", v: "rep" }]);
  if (!how) return;
  toast("Applying effect…", 20000);
  try {
    const src = await decodeBlob(await DB.blob(player.id)), out = await renderFx(src, kind), blob = encodeWav(out), peaks = computePeaks(out), r = player.r;
    if (how === "rep") {
      await DB.put(Object.assign({}, r, { duration: out.duration, size: blob.size, mime: "audio/wav", ext: "wav", peaks, markers: kind === "enhance" ? r.markers : [] }), blob);
      toast(FX_NAMES[kind] + " applied"); go("#/play/" + player.id);
    } else {
      const n = await saveNew({ blob, rec: { name: r.name + " (" + FX_NAMES[kind] + ")", mode: r.mode, duration: out.duration, peaks } });
      toast("Saved as new recording"); go("#/play/" + n.id);
    }
  } catch (e) { toast("Could not apply this effect."); }
}

/* ---------- layers: add voice layers on top of a recording, delete them, mix down ---------- */
const LY = { open: false, rec: null, prev: null };
function lyStop() { if (LY.prev) { try { LY.prev.pause(); URL.revokeObjectURL(LY.prev.src); } catch (e) { } LY.prev = null; } }
function lyAbort() {
  lyStop();
  if (LY.rec) { try { LY.rec.mr.onstop = null; if (LY.rec.mr.state !== "inactive") LY.rec.mr.stop(); } catch (e) { } LY.rec.stream.getTracks().forEach(t => t.stop()); LY.rec = null; }
  LY.open = false;
}
async function mixBuffer(r) {
  const items = [];
  if (!r.baseMuted) items.push({ buf: await decodeBlob(await DB.blob(r.id)), off: 0, vol: r.baseVol == null ? 1 : r.baseVol });
  for (const l of (r.layers || [])) { if (l.muted) continue; const b = await DB.blob(r.id + ":" + l.id); if (b) items.push({ buf: await decodeBlob(b), off: l.offset || 0, vol: l.vol == null ? 1 : l.vol }); }
  if (!items.length) return null;
  const len = Math.max.apply(null, items.map(i => i.off + i.buf.duration));
  const oc = new OfflineAudioContext(2, Math.max(1, Math.ceil(len * RATE)), RATE);
  items.forEach(i => { const s = oc.createBufferSource(); s.buffer = i.buf; const g = oc.createGain(); g.gain.value = i.vol; s.connect(g); g.connect(oc.destination); s.start(i.off); });
  const out = await oc.startRendering(); if (peakOf(out) > 0.98) normalizeBuf(out, 0.95); return out;
}
function openLayers() { if (!player) return; player.audio.pause(); LY.open = true; renderLayers(); const b = $("#layerBox"); if (b) b.scrollIntoView({ behavior: "smooth", block: "center" }); }
function renderLayers() {
  const box = $("#layerBox"); if (!box || !player) return;
  if (!LY.open) { box.innerHTML = ""; return; }
  const r = player.r, L = r.layers || [], total = Math.max(player.dur, ...L.map(l => (l.offset || 0) + l.duration)) || 1;
  const bar = (off, dur, mut) => '<div class="lbar"><div class="lseg' + (mut ? " mut" : "") + '" style="left:' + (off / total * 100) + '%;width:' + Math.max(2, dur / total * 100) + '%"></div></div>';
  const row = (id, name, sub, off, dur, vol, muted, del) => '<div class="ly" data-id="' + id + '"><div class="lyh"><div class="lyn">' + esc(name) + '<small>' + esc(sub) + '</small></div>' +
    (del ? '<button class="ib" data-act="ly_nudge" data-id="' + id + '" data-d="-0.5" aria-label="Start earlier">−</button><button class="ib" data-act="ly_nudge" data-id="' + id + '" data-d="0.5" aria-label="Start later">+</button>' : "") +
    '<button class="pill ' + (muted ? "on" : "") + '" data-act="ly_mute" data-id="' + id + '">' + (muted ? "Muted" : "Mute") + '</button>' +
    (del ? '<button class="ib" data-act="ly_del" data-id="' + id + '" aria-label="Delete layer">' + icon("trash") + '</button>' : "") + '</div>' + bar(off, dur, muted) +
    '<div class="lyv"><span>Volume</span><input type="range" min="0" max="200" step="5" value="' + Math.round(vol * 100) + '" data-vol="' + id + '"><b>' + Math.round(vol * 100) + '%</b></div></div>';
  const recording = !!LY.rec;
  box.innerHTML = '<div class="card"><div class="h">Layers</div>' +
    row("base", "Original recording", "Layer 1", 0, player.dur, r.baseVol == null ? 1 : r.baseVol, !!r.baseMuted, false) +
    L.map((l, i) => row(l.id, l.name, "Starts at " + fmtClock(l.offset || 0, true).slice(0, 7), l.offset || 0, l.duration, l.vol == null ? 1 : l.vol, !!l.muted, true)).join("") +
    '<p class="lytip">Move the playhead on the waveform to where the new voice should start, then tap Record layer. The mix plays while you record. Use headphones so the first voice is not recorded again.</p>' +
    '<button class="btn" style="width:100%;margin-bottom:8px" data-act="ly_rec">' + (recording ? "Stop and save layer" : "Record new layer") + '</button>' +
    '<div class="two" style="margin-bottom:8px"><button class="btn ghost" data-act="ly_prev"' + (recording ? " disabled" : "") + '>' + (LY.prev && !recording ? "Stop preview" : "Play mix") + '</button><button class="btn ghost" data-act="ly_close">Close</button></div>' +
    '<div class="two"><button class="btn" data-act="ly_new"' + (recording ? " disabled" : "") + '>Save mix as new</button><button class="btn" data-act="ly_rep"' + (recording ? " disabled" : "") + '>Replace original</button></div></div>';
  $$("#layerBox input[data-vol]").forEach(inp => {
    inp.oninput = () => { inp.nextElementSibling.textContent = inp.value + "%"; };
    inp.onchange = async () => { const v = inp.value / 100, id = inp.dataset.vol; if (id === "base") player.r = await DB.patch(player.id, { baseVol: v }); else { const ls = player.r.layers.map(l => l.id === id ? Object.assign({}, l, { vol: v }) : l); player.r = await DB.patch(player.id, { layers: ls }); } };
  });
}
async function layerAct(el, act) {
  const r = player.r, id = el.dataset.id;
  if (act === "ly_close") { lyAbort(); LY.open = false; return renderLayers(); }
  if (act === "ly_mute") { if (id === "base") player.r = await DB.patch(player.id, { baseMuted: !r.baseMuted }); else player.r = await DB.patch(player.id, { layers: r.layers.map(l => l.id === id ? Object.assign({}, l, { muted: !l.muted }) : l) }); lyStop(); return renderLayers(); }
  if (act === "ly_nudge") { player.r = await DB.patch(player.id, { layers: r.layers.map(l => l.id === id ? Object.assign({}, l, { offset: Math.max(0, +((l.offset || 0) + +el.dataset.d).toFixed(2)) }) : l) }); return renderLayers(); }
  if (act === "ly_del") {
    const l = r.layers.find(x => x.id === id); if (!l) return;
    if (!(await confirmBox("Delete this layer?", "“" + l.name + "” will be removed. The other layers are not changed.", "Delete layer"))) return;
    await DB.delBlob(r.id + ":" + id); player.r = await DB.patch(player.id, { layers: r.layers.filter(x => x.id !== id) }); lyStop(); toast("Layer deleted"); return renderLayers();
  }
  if (act === "ly_prev") {
    if (LY.prev) { lyStop(); return renderLayers(); }
    toast("Preparing mix…", 15000);
    try { const out = await mixBuffer(r); if (!out) return toast("All layers are muted."); const a = new Audio(URL.createObjectURL(encodeWav(out))); a.onended = () => { lyStop(); renderLayers(); }; LY.prev = a; await a.play(); toast("Playing mix", 1200); } catch (e) { toast("Could not play the mix."); }
    return renderLayers();
  }
  if (act === "ly_rec") return LY.rec ? lyFinish() : lyStart();
  if (act === "ly_new" || act === "ly_rep") {
    toast("Mixing…", 20000);
    try {
      const out = await mixBuffer(r); if (!out) return toast("All layers are muted.");
      const blob = encodeWav(out), peaks = computePeaks(out);
      if (act === "ly_rep") { for (const l of (r.layers || [])) await DB.delBlob(r.id + ":" + l.id); await DB.put(Object.assign({}, r, { duration: out.duration, size: blob.size, mime: "audio/wav", ext: "wav", peaks, layers: [], baseVol: 1, baseMuted: false }), blob); toast("Mix saved over the original"); go("#/play/" + r.id); }
      else { const n = await saveNew({ blob, rec: { name: r.name + " (Mixed)", mode: r.mode, duration: out.duration, peaks } }); toast("Saved as new recording"); go("#/play/" + n.id); }
    } catch (e) { toast("Could not mix the layers."); }
  }
}
async function lyStart() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) return toast("This browser cannot record audio.");
  lyStop(); const off = +player.audio.currentTime.toFixed(2);
  let mixUrl = null;
  try { const out = await mixBuffer(player.r); if (out) mixUrl = URL.createObjectURL(encodeWav(out)); } catch (e) { }
  let stream;
  try { const aud = { echoCancellation: true, noiseSuppression: !!Settings.get("noise"), autoGainControl: !!Settings.get("agc") }; if (Settings.get("deviceId")) aud.deviceId = { ideal: Settings.get("deviceId") }; stream = await navigator.mediaDevices.getUserMedia({ audio: aud }); }
  catch (e) { return toast("Microphone permission was denied or no microphone was found.", 3500); }
  const f = Settings.get("format"), mime = pickMime(f === "wav" ? "auto" : f);
  let mr; try { mr = new MediaRecorder(stream, mime ? { mimeType: mime } : {}); } catch (e) { stream.getTracks().forEach(t => t.stop()); return toast("Could not start the recorder."); }
  const chunks = []; mr.ondataavailable = ev => { if (ev.data && ev.data.size) chunks.push(ev.data); };
  LY.rec = { mr, stream, chunks, off, t0: performance.now(), mime: mr.mimeType || mime || "audio/webm" };
  if (mixUrl) { const a = new Audio(mixUrl); LY.prev = a; a.onloadedmetadata = () => { try { a.currentTime = Math.min(off, a.duration || off); } catch (e) { } a.play().catch(() => { }); }; a.load(); }
  mr.start(500); vib(30); renderLayers();
}
async function lyFinish() {
  const R = LY.rec; if (!R) return; const dur = (performance.now() - R.t0) / 1000;
  await new Promise(res => { R.mr.onstop = res; try { R.mr.state !== "inactive" ? R.mr.stop() : res(); } catch (e) { res(); } });
  R.stream.getTracks().forEach(t => t.stop()); LY.rec = null; lyStop();
  if (!R.chunks.length) return renderLayers();
  const blob = new Blob(R.chunks, { type: R.mime }), id = uid(), n = (player.r.layers || []).length + 1;
  await DB.putBlob(player.id + ":" + id, blob);
  const layer = { id, name: "Voice layer " + n, offset: R.off, vol: 1, muted: false, duration: dur, mime: R.mime.split(";")[0], ext: extOf(R.mime) };
  player.r = await DB.patch(player.id, { layers: (player.r.layers || []).concat(layer) });
  vib(30); toast("Layer saved"); renderLayers();
}

/* ---------- trim ---------- */
let trimState = null;
function openTrim() {
  if (!player) return; player.audio.pause();
  const d = player.dur; trimState = { s: 0, e: d, mode: "keep" };
  $("#trimBox").innerHTML = '<div class="card"><div class="h">Trim</div><div class="opt"><button class="on" data-act="t_keep">Keep selection</button><button data-act="t_remove">Remove selection</button></div>' +
    '<div class="rg"><label><span>Start</span><b id="ts">00:00.0</b></label><input type="range" id="rs" min="0" max="' + d + '" step="0.1" value="0"><label><span>End</span><b id="te">' + fmtClock(d) + '</b></label><input type="range" id="re" min="0" max="' + d + '" step="0.1" value="' + d + '"></div>' +
    '<div class="two" style="margin-bottom:8px"><button class="btn ghost" data-act="t_prev">Preview</button><button class="btn ghost" data-act="t_cancel">Cancel</button></div>' +
    '<div class="two"><button class="btn" data-act="t_new">Save as new</button><button class="btn" data-act="t_rep">Replace original</button></div></div>';
  $("#rs").oninput = () => { trimState.s = Math.min(+$("#rs").value, trimState.e - 0.1); $("#rs").value = trimState.s; paintTrim(); };
  $("#re").oninput = () => { trimState.e = Math.max(+$("#re").value, trimState.s + 0.1); $("#re").value = trimState.e; paintTrim(); };
  paintTrim(); $("#trimBox").scrollIntoView({ behavior: "smooth", block: "center" });
}
function paintTrim() { if (!trimState) return; const s = $("#ts"), e = $("#te"); if (s) s.textContent = fmtClock(trimState.s, true).slice(0, 7); if (e) e.textContent = fmtClock(trimState.e, true).slice(0, 7); }
async function trimAct(act) {
  const T = trimState; if (!T || !player) return;
  if (act === "t_cancel") { trimState = null; $("#trimBox").innerHTML = ""; return; }
  if (act === "t_keep" || act === "t_remove") { T.mode = act === "t_keep" ? "keep" : "remove"; $$("#trimBox .opt button").forEach(b => b.classList.toggle("on", b.dataset.act === act)); return; }
  if (act === "t_prev") { const a = player.audio; a.currentTime = T.s; a.play(); const stop = () => { if (a.currentTime >= T.e) { a.pause(); a.removeEventListener("timeupdate", stop); } }; a.addEventListener("timeupdate", stop); return; }
  if (T.mode === "remove" && T.s <= 0.05 && T.e >= player.dur - 0.05) return toast("Nothing would be left. Choose a smaller selection.");
  toast("Processing…", 10000);
  try {
    const src = await decodeBlob(await DB.blob(player.id));
    const out = T.mode === "keep" ? sliceBuffer(src, T.s, T.e) : concatBuffers([sliceBuffer(src, 0, T.s), sliceBuffer(src, T.e, src.duration)]);
    const blob = encodeWav(out), peaks = computePeaks(out), r = player.r;
    if (act === "t_rep") {
      await DB.put(Object.assign({}, r, { duration: out.duration, size: blob.size, mime: "audio/wav", ext: "wav", peaks, markers: [] }), blob);
      toast("Original replaced"); trimState = null; go("#/play/" + player.id); location.hash === "#/play/" + player.id && route();
    } else {
      const n = await saveNew({ blob, rec: { name: r.name + " (trimmed)", mode: r.mode, duration: out.duration, peaks } });
      toast("Saved as new recording"); trimState = null; go("#/play/" + n.id);
    }
  } catch (e) { toast("Could not trim this recording."); }
}

/* =====================================================================
   TRASH, SETTINGS, DOCS
   ===================================================================== */
async function viewTrash() {
  await loadRecs();
  const items = S.recs.filter(r => r.deleted).sort((a, b) => b.deletedAt - a.deletedAt);
  app.innerHTML = '<div class="top"><button class="ib" data-act="back">' + icon("back") + '</button><h2>Trash</h2><button class="ib" data-act="empty" aria-label="Empty trash">' + icon("trash") + '</button></div>' +
    '<div class="sub">Items are deleted forever after ' + Settings.get("trashDays") + ' days.</div>' +
    (items.length ? items.map(r => { const left = Math.max(0, Math.ceil(((r.deletedAt || 0) + Settings.get("trashDays") * 864e5 - Date.now()) / 864e5)); return '<div class="row" data-id="' + r.id + '"><div class="meta" data-act="item"><div class="nm">' + esc(r.name) + '</div><div class="dt">' + fmtDur(r.duration) + ' · ' + left + ' days left</div></div><button class="ib" data-act="item" aria-label="Options">' + icon("more") + '</button></div>'; }).join("") : '<div class="empty"><div class="big">' + icon("trash") + '</div><h3>Trash is empty</h3></div>');
  app.onclick = async e => {
    const el = e.target.closest("[data-act]"); if (!el) return; const a = el.dataset.act;
    if (a === "back") return go("#/");
    if (a === "empty") { if (items.length && await confirmBox("Empty Trash?", items.length + " recording(s) will be deleted forever.", "Delete forever")) { for (const r of items) await DB.remove(r.id); toast("Trash emptied"); viewTrash(); } return; }
    if (a === "item") { const id = el.closest(".row").dataset.id; const v = await sheet("", [{ t: "Restore", v: "r" }, { t: "Delete forever", v: "d", cls: "danger" }]); if (v === "r") { await DB.patch(id, { deleted: false, deletedAt: 0 }); toast("Restored"); viewTrash(); } else if (v === "d" && await confirmBox("Delete forever?", "This cannot be undone.", "Delete forever")) { await DB.remove(id); viewTrash(); } }
  };
}
const SET = [
  ["Recording", [
    { k: "mode", t: "Recording mode", h: "Applies a preset for noise, echo, gain, stereo and quality", type: "sel", o: Object.keys(MODES).map(k => [k, MODES[k].n]), on: v => Settings.applyMode(v), re: true },
    { k: "format", t: "File format", h: "Auto uses what your browser supports. WAV is larger but universal", type: "sel", o: [["auto", "Auto"], ["webm", "WebM (Opus)"], ["m4a", "M4A (if supported)"], ["ogg", "OGG (if supported)"], ["wav", "WAV"]] },
    { k: "bitrate", t: "Quality", type: "sel", num: 1, o: [[32000, "Low (32 kbps)"], [64000, "Medium (64 kbps)"], [96000, "Good (96 kbps)"], [128000, "High (128 kbps)"], [192000, "Best (192 kbps)"]] },
    { k: "deviceId", t: "Microphone", type: "mic" },
    { k: "stereo", t: "Stereo recording", h: "Only if your microphone supports it", type: "tg" },
    { k: "noise", t: "Noise suppression", type: "tg" }, { k: "echo", t: "Echo cancellation", type: "tg" }, { k: "agc", t: "Automatic gain control", type: "tg" },
    { k: "countdown", t: "Start countdown", type: "sel", num: 1, o: [[0, "Off"], [3, "3 seconds"], [5, "5 seconds"], [10, "10 seconds"]] },
    { k: "maxMinutes", t: "Auto-stop after", h: "Saves automatically at the limit", type: "sel", num: 1, o: [[0, "Never"], [5, "5 minutes"], [15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"], [120, "2 hours"]] },
    { k: "silenceSec", t: "Stop on silence", h: "Saves after this much silence", type: "sel", num: 1, o: [[0, "Off"], [5, "5 seconds"], [10, "10 seconds"], [30, "30 seconds"], [60, "60 seconds"]] },
    { k: "wake", t: "Keep screen on while recording", type: "tg" }, { k: "vibrate", t: "Vibration feedback", type: "tg" }]],
  ["Playback", [
    { k: "speed", t: "Default speed", type: "sel", num: 1, o: [[0.5, "0.5x"], [0.75, "0.75x"], [1, "1x"], [1.25, "1.25x"], [1.5, "1.5x"], [2, "2x"]] },
    { k: "skip", t: "Skip interval", type: "sel", num: 1, o: [[5, "5 seconds"], [10, "10 seconds"], [15, "15 seconds"], [30, "30 seconds"]] }]],
  ["Library", [
    { k: "sort", t: "Sort recordings by", type: "sel", o: [["newest", "Newest"], ["oldest", "Oldest"], ["name", "Name"], ["longest", "Longest"], ["largest", "Largest"]] },
    { k: "confirmDelete", t: "Confirm before deleting", type: "tg" },
    { k: "trashDays", t: "Keep deleted items for", type: "sel", num: 1, o: [[7, "7 days"], [30, "30 days"], [60, "60 days"], [90, "90 days"]] },
    { k: "theme", t: "Theme", type: "sel", o: [["auto", "Match device"], ["dark", "Dark"], ["light", "Light"]], on: () => applyTheme() }]]
];
function settingRow(s) {
  const v = Settings.get(s.k), l = '<div class="l">' + esc(s.t) + (s.h ? '<small>' + esc(s.h) + '</small>' : "") + '</div>';
  if (s.type === "tg") return '<div class="set" data-k="' + s.k + '">' + l + '<button class="sw ' + (v ? "on" : "") + '" role="switch" aria-checked="' + !!v + '" aria-label="' + esc(s.t) + '" data-tg="' + s.k + '"></button></div>';
  if (s.type === "mic") return '<div class="set">' + l + '<select data-k="deviceId" id="micSel"><option value="">Default</option></select></div>';
  return '<div class="set">' + l + '<select data-k="' + s.k + '" aria-label="' + esc(s.t) + '">' + s.o.map(o => '<option value="' + o[0] + '"' + (String(o[0]) === String(v) ? " selected" : "") + '>' + esc(o[1]) + '</option>').join("") + '</select></div>';
}
async function viewSettings() {
  app.innerHTML = '<div class="top"><button class="ib" data-act="back">' + icon("back") + '</button><h2>Settings</h2></div>' +
    SET.map(g => '<div class="setg"><h4>' + g[0] + '</h4>' + g[1].map(settingRow).join("") + '</div>').join("") +
    '<div class="setg"><h4>Storage</h4><div class="set"><div class="l">Used by recordings<small id="usage">Calculating…</small></div></div></div>' +
    '<div class="setg"><h4>More</h4><button class="set" style="width:100%" data-act="about"><div class="l">About and limits</div></button><button class="set" style="width:100%" data-act="privacy"><div class="l">Privacy</div></button><button class="set" style="width:100%" data-act="reset"><div class="l">Reset settings</div></button></div>';
  const flat = SET.flatMap(g => g[1]);
  app.onclick = async e => {
    const el = e.target.closest("[data-act],[data-tg]"); if (!el) return;
    if (el.dataset.tg) { const k = el.dataset.tg; const nv = !Settings.get(k); Settings.set(k, nv); el.classList.toggle("on", nv); el.setAttribute("aria-checked", nv); return; }
    const a = el.dataset.act;
    if (a === "back") return go("#/");
    if (a === "about" || a === "privacy") return go("#/" + a);
    if (a === "reset" && await confirmBox("Reset settings?", "Your recordings are not affected.", "Reset")) { const c = Settings.get("counters"); LS.set("rec_settings", { counters: c }); Settings.load(); applyTheme(); toast("Settings reset"); viewSettings(); }
  };
  app.onchange = e => {
    const sel = e.target.closest("select[data-k]"); if (!sel) return;
    const def = flat.find(s => s.k === sel.dataset.k); if (!def) return;
    const v = def.num ? +sel.value : sel.value; Settings.set(def.k, v);
    if (def.on) def.on(v); if (def.re) viewSettings(); else toast("Saved");
  };
  try { const d = await navigator.mediaDevices.enumerateDevices(), ms = $("#micSel"); d.filter(x => x.kind === "audioinput").forEach((x, i) => { const o = document.createElement("option"); o.value = x.deviceId; o.textContent = x.label || "Microphone " + (i + 1); if (x.deviceId === Settings.get("deviceId")) o.selected = true; ms.appendChild(o); }); } catch (e) { }
  try { const all = await DB.all(); const sz = all.reduce((n, r) => n + (r.size || 0), 0); let q = ""; if (navigator.storage && navigator.storage.estimate) { const est = await navigator.storage.estimate(); if (est.quota) q = " of about " + fmtSize(est.quota) + " available"; } $("#usage").textContent = all.length + " recordings, " + fmtSize(sz) + q; } catch (e) { }
}
function viewDoc(which) {
  const docs = {
    about: '<h3>About Recorder</h3><p>A voice recorder that runs in your browser and can be installed to your home screen. Version 1.0.</p><h3>What it can do</h3><p>Record with pause and resume (each pause makes a clip you can play or delete before saving), add flags, text notes and photos at any moment, play back with speed control, trim, merge, rename, star, search, share and download. Modes: Standard, Interview, Meeting, Lecture, Music and Voice memo. Layers: add extra voice layers on top of a recording (like a voice-over), delete or mute any layer, then mix them into one file. Voice tools: a teleprompter (scrolling script while you record), Enhance voice (basic noise reduction and volume balancing) and a voice changer (Chipmunk, Deep, Robot, Echo, Telephone). These are simple audio filters, not AI, so results on very noisy audio are limited.</p><h3>Limits you should know</h3><ul><li>It is a web app, not a native Android app. Install it from the browser menu with “Add to Home screen”.</li><li>Recording while the screen is locked or the app is in the background depends on your phone and browser. Many phones pause web audio capture. Keep the screen on for important recordings.</li><li>There is no MP3 export. Formats are WebM, M4A or OGG (what your browser supports) and WAV.</li><li>There is no earpiece “Receiver mode”, which browsers cannot control.</li><li>A recording in progress is held in memory. If the browser closes or crashes during a recording, that recording is lost.</li></ul>',
    privacy: '<h3>Privacy</h3><p>Everything stays on this device. Recordings, notes, photos and settings are stored in your browser’s local storage. Nothing is uploaded and there is no account, tracking or analytics.</p><p>Clearing site data in your browser deletes your recordings. Use Download or Share to keep backups of important ones.</p><p>The microphone is used only while you are recording. Photos added as markers are stored inside the recording on this device.</p>'
  };
  app.innerHTML = '<div class="top"><button class="ib" data-act="back">' + icon("back") + '</button><h2>' + (which === "about" ? "About" : "Privacy") + '</h2></div><div class="doc">' + docs[which] + '</div>';
  app.onclick = e => { if (e.target.closest("[data-act=back]")) go("#/settings"); };
}
window.__rec = { silenceCheck, groupOf, resamplePeaks, encodeWav, fmtClock };
