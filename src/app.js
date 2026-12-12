import { QuietEngine } from './engine/quiet.js';
import { rowsToCSV } from './engine/metrics.js';
import { STRINGS } from './i18n.js';

// ---------- settings ----------
const query = new URLSearchParams(location.search);
const MASK_W = 160;                  // mask grid width; height follows the camera's aspect ratio
const LEARN_FRAMES = 25;
const LEARN_COUNTDOWN_S = query.has('countdown') ? Math.max(0, Number(query.get('countdown')) || 0) : 2;
const STILL_S = query.has('still') ? Number(query.get('still')) : 30;   // bench-test protocol, guide 03 §5.2
const MOVING_S = query.has('moving') ? Number(query.get('moving')) : 30;
const MOVED_FRAC = 0.6;              // raw object fraction that suggests the camera moved
const MOVED_FRAMES = 45;             // ...for this many frames in a row (1.5 s at 30 fps)
const FADE_MS = 300;                 // Sable on/off fades; nothing switches instantly
const RECENT = 30;                   // frames averaged for the live numbers

const COLOURS = { black: [0, 0, 0], navy: [8, 18, 48], grey: [70, 70, 70], white: [255, 255, 255] };
const OUTLINES = { off: null, yellow: [255, 214, 0], red: [255, 48, 48], white: [255, 255, 255] };

const $ = (id) => document.getElementById(id);
const video = $('video');
const out = $('out');
const octx = out.getContext('2d');
const frameCanvas = document.createElement('canvas');      // full-size copy of the frame the mask belongs to
const fctx = frameCanvas.getContext('2d');
const grab = document.createElement('canvas');             // mask-size copy fed to the engine
const gctx = grab.getContext('2d', { willReadFrequently: true });
const overlay = document.createElement('canvas');          // mask-size dark layer, upscaled when drawn (feathers edges)
const vctx = overlay.getContext('2d');
let overlayImg = null;

const state = {
  lang: localStorage.getItem('sable-lang') === 'es' ? 'es' : 'en',
  status: { key: 'ready', vars: {} },
  stream: null,
  running: false,
  learned: false,
  busy: false,
  frozen: false,
  sableOn: true,
  fade: 0,
  lastRenderT: 0,
  engine: null,
  mw: MASK_W,
  mh: 120,
  mask: null,
  recent: [],
  rec: null,
  saved: {},
  movedFrames: 0,
  lastUi: 0,
  lastTick: 0,
  loopRestarts: 0,
  useTimer: false,
};

// ---------- text ----------
function t(key, vars = {}) {
  const s = STRINGS[state.lang][key] ?? STRINGS.en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}

function setStatus(key, vars = {}) {
  state.status = { key, vars };
  $('status').textContent = t(key, vars);
}

function applyLanguage() {
  document.documentElement.lang = state.lang;
  document.title = t('pageTitle');
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-aria]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nAria)));
  $('lang').lang = state.lang === 'en' ? 'es' : 'en';
  setStatus(state.status.key, state.status.vars);
  updateButtons();
}

// ---------- camera ----------
function stopStream() {
  if (state.stream) state.stream.getTracks().forEach((tr) => tr.stop());
  state.stream = null;
}

async function startCamera(deviceId = '') {
  if (!navigator.mediaDevices?.getUserMedia) { setStatus('noCamApi'); return; }
  stopStream();
  const size = { width: { ideal: 640 }, height: { ideal: 480 } };
  const constraints = {
    audio: false,
    video: deviceId ? { deviceId: { exact: deviceId }, ...size } : { facingMode: { ideal: 'environment' }, ...size },
  };
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    setStatus('camError', { msg: err.message || err.name });
    return;
  }
  state.stream = stream;
  video.srcObject = stream;
  await video.play();
  if (!video.videoWidth) await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 480;
  out.width = frameCanvas.width = vw;
  out.height = frameCanvas.height = vh;
  state.mw = MASK_W;
  state.mh = Math.max(16, Math.round((MASK_W * vh) / vw));
  grab.width = overlay.width = state.mw;
  grab.height = overlay.height = state.mh;
  overlayImg = vctx.createImageData(state.mw, state.mh);
  newEngine();
  await listCameras(stream);
  setStatus('camOn');
  if (!state.running) {
    state.running = true;
    scheduleFrame();
  }
  updateButtons();
}

async function listCameras(stream) {
  const sel = $('camera');
  const current = stream.getVideoTracks()[0];
  const currentId = current?.getSettings().deviceId;
  let cams = [];
  try { cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'); } catch { /* ignore */ }
  sel.replaceChildren(...cams.map((d, k) => {
    const o = document.createElement('option');
    o.value = d.deviceId;
    o.textContent = d.label || `${t('cameraLabel')} ${k + 1}`;
    o.selected = d.deviceId === currentId;
    return o;
  }));
  sel.disabled = cams.length < 2;
  const camName = $('camname');
  if (!camName.dataset.edited) camName.value = shortName(current?.label || 'camera');
}

function shortName(label) {
  return label.replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim().slice(0, 30) || 'camera';
}

// ---------- engine ----------
function engineParams() {
  return {
    gainUp: Number($('up').value),
    gainDown: Number($('down').value),
    margin: Number($('margin').value),
  };
}

function newEngine() {
  const smoothing = state.engine ? state.engine.smoothing : true;
  state.engine = new QuietEngine({ width: state.mw, height: state.mh, params: { ...engineParams(), smoothing } });
  state.learned = false;
  state.frozen = false;
  state.mask = new Float32Array(state.mw * state.mh);
  state.recent = [];
  state.movedFrames = 0;
  state.fade = 0;
}

function applyParams() {
  $('dimv').textContent = Number($('dim').value).toFixed(2);
  $('upv').textContent = Number($('up').value).toFixed(2);
  $('downv').textContent = Number($('down').value).toFixed(2);
  $('marginv').textContent = $('margin').value;
  state.engine?.setParams(engineParams());
  if (state.frozen) render();
}

// ---------- frame loop ----------
// Processing runs once per camera frame (requestVideoFrameCallback). In testing,
// that callback occasionally stopped firing, which freezes the picture. A watchdog
// restarts the loop after 1 s without a frame; after a second stall it switches to
// a plain timer (one frame per FALLBACK_MS), which does not depend on the display's
// refresh. Restarts are counted in the CSV (loop_restarts) so a bench recording
// shows if one happened.
const FALLBACK_MS = 30;
let loopGen = 0;

function scheduleFrame(gen = loopGen) {
  const cb = () => onVideoFrame(gen);
  if (state.useTimer) setTimeout(cb, FALLBACK_MS);
  else if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(cb);
  else requestAnimationFrame(cb);
}

function onVideoFrame(gen) {
  if (gen !== loopGen || !state.running) return;
  const t0 = performance.now();
  state.lastTick = t0;
  try {
    if (!state.frozen) processFrame(t0);
  } catch (err) {
    console.error('Sable frame error:', err);
  } finally {
    scheduleFrame(gen);
  }
}

function processFrame(t0) {
  fctx.drawImage(video, 0, 0, frameCanvas.width, frameCanvas.height);
  if (state.learned && !state.busy) {
    gctx.drawImage(frameCanvas, 0, 0, state.mw, state.mh);
    const rgba = gctx.getImageData(0, 0, state.mw, state.mh).data;
    const { mask, stats } = state.engine.processRGBA(rgba, t0);
    state.mask.set(mask);
    render();
    stats.frame_ms = performance.now() - t0;
    stats.loop_restarts = state.loopRestarts;
    afterFrame(stats, t0);
  } else {
    render();
  }
}

setInterval(() => {
  if (!state.running || state.busy || video.paused || document.visibilityState !== 'visible') return;
  if (performance.now() - state.lastTick < 1000) return;
  state.loopRestarts++;
  if (state.loopRestarts >= 2) state.useTimer = true;
  loopGen++;
  state.engine?.markGap();
  state.lastTick = performance.now();
  console.warn(`Sable: frame loop restarted (${state.loopRestarts}); ${state.useTimer ? 'using timer fallback' : 'retrying video-frame callback'}`);
  scheduleFrame(loopGen);
}, 500);

function frozenLoop() {
  if (!state.frozen) return;
  render();
  requestAnimationFrame(frozenLoop);
}

// Resolves on the next camera frame, or after 100 ms if the callback does not fire.
function nextVideoFrame() {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 100);
    const done = () => { clearTimeout(timer); resolve(); };
    if (video.requestVideoFrameCallback && !state.useTimer) video.requestVideoFrameCallback(done);
    else setTimeout(done, FALLBACK_MS);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function afterFrame(stats, t0) {
  state.recent.push(stats);
  if (state.recent.length > RECENT) state.recent.shift();

  if (state.rec) {
    const rec = state.rec;
    const elapsed = (t0 - rec.t0) / 1000;
    rec.rows.push({ ...stats, scene: rec.scene, camera: rec.camera, phase: elapsed < STILL_S ? 'still' : 'moving' });
    if (!rec.cued && elapsed >= STILL_S) {
      rec.cued = true;
      beep();
      setStatus('recMove', { s: MOVING_S });
    }
    const left = elapsed < STILL_S ? STILL_S - elapsed : STILL_S + MOVING_S - elapsed;
    const badge = $('rec-badge');
    badge.hidden = false;
    badge.textContent = t(elapsed < STILL_S ? 'recBadgeStill' : 'recBadgeMoving', { s: Math.max(0, Math.ceil(left)) });
    if (elapsed >= STILL_S + MOVING_S) stopRecording(true);
  }

  if (stats.obj_frac_raw > MOVED_FRAC) {
    state.movedFrames++;
    if (state.movedFrames === MOVED_FRAMES) setStatus('moved');
  } else {
    state.movedFrames = 0;
  }

  if (t0 - state.lastUi > 250) {
    state.lastUi = t0;
    showStats();
  }
}

// ---------- drawing ----------
function settings() {
  return {
    colour: COLOURS[$('colour').value] || COLOURS.black,
    outline: OUTLINES[$('outline').value] || null,
    dim: Number($('dim').value),
    split: Number($('split').value) / 100,
    numbers: $('numbers').checked,
  };
}

// Softens only the outer edge of the dark layer: keep = max(mask, 3x3 box blur of mask).
// The background next to an object gets slightly lighter; an object never gets darker.
let soft = null;
function softenOuterEdge(mask, mw, mh) {
  if (!soft || soft.length !== mask.length) soft = new Float32Array(mask.length);
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= mh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= mw) continue;
          sum += mask[yy * mw + xx]; n++;
        }
      }
      const i = y * mw + x;
      soft[i] = Math.max(mask[i], sum / n);
    }
  }
  return soft;
}

function paintOverlay(mask, fade, { colour, outline, dim }) {
  const d = overlayImg.data;
  const { mw, mh } = state;
  const [r, g, b] = colour;
  const keep = softenOuterEdge(mask, mw, mh);
  for (let i = 0; i < mask.length; i++) {
    const k = i * 4;
    d[k] = r; d[k + 1] = g; d[k + 2] = b;
    d[k + 3] = Math.round(fade * dim * (1 - keep[i]) * 255);
  }
  if (outline) {
    // Outline pixels sit just inside the 0.5 contour, which lies in the safety margin, not on the object.
    const [orr, og, ob] = outline;
    for (let y = 1; y < mh - 1; y++) {
      for (let x = 1; x < mw - 1; x++) {
        const i = y * mw + x;
        if (mask[i] < 0.5) continue;
        if (mask[i - 1] < 0.5 || mask[i + 1] < 0.5 || mask[i - mw] < 0.5 || mask[i + mw] < 0.5) {
          const k = i * 4;
          d[k] = orr; d[k + 1] = og; d[k + 2] = ob;
          d[k + 3] = Math.round(fade * 255);
        }
      }
    }
  }
  vctx.putImageData(overlayImg, 0, 0);
}

function drawComposite(ctx, w, h, opts) {
  ctx.drawImage(frameCanvas, 0, 0, w, h);
  if (opts.fade > 0.001 && state.learned) {
    paintOverlay(state.mask, opts.fade, opts);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const sx = Math.round(opts.split * w);
    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, 0, w - sx, h);
    ctx.clip();
    ctx.drawImage(overlay, 0, 0, w, h);
    ctx.restore();
    if (opts.split > 0 && opts.split < 1) drawDivider(ctx, sx, w, h);
  }
  if (opts.numbers && state.recent.length) drawNumbers(ctx, w, h);
}

function drawDivider(ctx, sx, w, h) {
  ctx.fillStyle = '#fff';
  ctx.fillRect(sx - 1, 0, 3, h);
  const fs = Math.max(12, Math.round(w / 36));
  ctx.font = `600 ${fs}px Montserrat, system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  const pad = fs * 0.4;
  const label = (text, x, alignRight) => {
    const tw = ctx.measureText(text).width;
    const bx = alignRight ? x - tw - pad * 3 : x + pad;
    ctx.fillStyle = 'rgba(4,4,11,0.75)';
    ctx.fillRect(bx, pad, tw + pad * 2, fs + pad * 2);
    ctx.fillStyle = '#fff';
    ctx.fillText(text, bx + pad, pad * 2);
  };
  label(t('original'), sx, true);
  label('Sable', sx, false);
}

const mean = (arr, key) => {
  const v = arr.map((r) => r[key]).filter(Number.isFinite);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN;
};

function drawNumbers(ctx, w, h) {
  const r = state.recent;
  const last = r[r.length - 1];
  const parts = [
    `${t('frameTime')} ${fmt(mean(r, 'frame_ms'), 1)} ms`,
    `IoU ${fmt(mean(r, 'iou_prev'), 3)}`,
    `${t('darkened')} ${fmt(last.darkened_pct, 0)}%`,
  ];
  if (!state.engine.smoothing) parts.push(t('smoothOffStatus'));
  const text = parts.join('  ·  ');
  const fs = Math.max(12, Math.round(w / 40));
  ctx.font = `600 ${fs}px Montserrat, system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  const pad = fs * 0.5;
  const tw = ctx.measureText(text).width;
  ctx.fillStyle = 'rgba(4,4,11,0.75)';
  ctx.fillRect(pad, h - fs - pad * 3, tw + pad * 2, fs + pad * 2);
  ctx.fillStyle = '#fff';
  ctx.fillText(text, pad * 2, h - fs - pad * 2);
}

function render() {
  const now = performance.now();
  const dt = state.lastRenderT ? Math.min(100, now - state.lastRenderT) : 0;
  state.lastRenderT = now;
  const target = state.sableOn && state.learned ? 1 : 0;
  const step = dt / FADE_MS;
  state.fade = target > state.fade ? Math.min(target, state.fade + step) : Math.max(target, state.fade - step);
  drawComposite(octx, out.width, out.height, { ...settings(), fade: state.fade });
}

// ---------- live numbers ----------
const fmt = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '–');
const pct = (v) => (Number.isFinite(v) ? `${(v * 100).toFixed(2)}%` : '–');

function showStats() {
  const r = state.recent;
  if (!r.length) return;
  const last = r[r.length - 1];
  const intervals = r.map((x) => x.camera_frame_interval_ms).filter(Number.isFinite).sort((a, b) => a - b);
  const medInterval = intervals.length ? intervals[intervals.length >> 1] : NaN;
  $('s-frame').textContent = `${fmt(mean(r, 'frame_ms'), 1)} ms`;
  $('s-fps').textContent = fmt(1000 / medInterval, 0);
  $('s-dark').textContent = `${fmt(last.darkened_pct, 1)}%`;
  $('s-iou').textContent = fmt(mean(r, 'iou_prev'), 3);
  $('s-raw').textContent = pct(mean(r, 'raw_flip_frac'));
  $('s-flip').textContent = pct(mean(r, 'flip_frac'));
  $('s-show').textContent = fmt(last.show_lag_frames, 1);
  $('s-hide').textContent = fmt(last.hide_lag_frames, 1);
  $('s-exp').textContent = `×${fmt(last.exposure_gain, 2)}`;
}

// ---------- actions ----------
async function learnTable() {
  if (!state.running || state.busy) return;
  if (state.rec) stopRecording(false);
  state.busy = true;
  state.learned = false;
  setFrozen(false);
  updateButtons();
  for (let s = LEARN_COUNTDOWN_S; s > 0; s--) {
    setStatus('learnCountdown', { s });
    await sleep(1000);
  }
  setStatus('learning');
  const frames = [];
  for (let i = 0; i < LEARN_FRAMES; i++) {
    await nextVideoFrame();
    gctx.drawImage(video, 0, 0, state.mw, state.mh);
    frames.push(Uint8ClampedArray.from(gctx.getImageData(0, 0, state.mw, state.mh).data));
  }
  state.engine.learn(frames);
  applyParams();
  state.recent = [];
  state.movedFrames = 0;
  state.fade = 0;
  state.learned = true;
  state.busy = false;
  setStatus('learned');
  updateButtons();
}

function resetAll() {
  if (state.rec) stopRecording(false);
  setFrozen(false);
  newEngine();
  setStatus('resetDone');
  updateButtons();
}

function toggleSable() {
  if (!state.learned) { setStatus('needLearn'); return; }
  state.sableOn = !state.sableOn;
  updateButtons();
}

function setFrozen(on) {
  const was = state.frozen;
  state.frozen = on && state.learned;
  if (state.frozen && !was) requestAnimationFrame(frozenLoop);
  if (was && !state.frozen) state.engine?.markGap();
}

function toggleFreeze() {
  if (!state.learned) { setStatus('needLearn'); return; }
  setFrozen(!state.frozen);
  setStatus(state.frozen ? 'frozen' : 'live');
  updateButtons();
}

function sanitize(s) {
  return String(s).trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x';
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

const canvasBlob = (c) => new Promise((resolve) => c.toBlob(resolve, 'image/png'));

// Saves three PNGs of one frozen frame, all the size of the camera frame:
//   <scene>_f<k>_original.png  the frame with Sable off
//   <scene>_f<k>_sable.png     the same frame with Sable fully on (no compare split, no outline, no numbers)
//   <scene>_f<k>_mask.png      the mask as the viewer sees it: white = kept, black = darkened
// Paint objects magenta on a copy of the original (labels.png) and run tools/score_foreground.py.
async function saveFrame() {
  if (!state.learned) { setStatus('needLearn'); return; }
  if (!state.frozen) { setFrozen(true); updateButtons(); }
  const scene = sanitize($('scene').value || 'S1');
  const k = (state.saved[scene] = (state.saved[scene] || 0) + 1);
  const base = `${scene}_f${k}`;
  const w = frameCanvas.width;
  const h = frameCanvas.height;
  const opts = { ...settings(), outline: null, numbers: false, split: 0, fade: 1 };

  const sable = document.createElement('canvas');
  sable.width = w; sable.height = h;
  drawComposite(sable.getContext('2d'), w, h, opts);

  const maskSmall = document.createElement('canvas');
  maskSmall.width = state.mw; maskSmall.height = state.mh;
  const mctx = maskSmall.getContext('2d');
  const img = mctx.createImageData(state.mw, state.mh);
  for (let i = 0; i < state.mask.length; i++) {
    const v = Math.round(state.mask[i] * 255);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  mctx.putImageData(img, 0, 0);
  const maskFull = document.createElement('canvas');
  maskFull.width = w; maskFull.height = h;
  const mf = maskFull.getContext('2d');
  mf.imageSmoothingEnabled = true;
  mf.imageSmoothingQuality = 'high';
  mf.drawImage(maskSmall, 0, 0, w, h);

  const files = [[frameCanvas, 'original'], [sable, 'sable'], [maskFull, 'mask']];
  for (const [c, suffix] of files) {
    downloadBlob(await canvasBlob(c), `${base}_${suffix}.png`);
    await sleep(300);
  }
  setStatus('saved', { base });
}

function toggleRecording() {
  if (state.rec) { stopRecording(false); return; }
  if (!state.learned) { setStatus('needLearn'); return; }
  setFrozen(false);
  state.engine.resetLag();
  state.rec = {
    rows: [],
    t0: performance.now(),
    scene: $('scene').value.trim() || 'S1',
    camera: $('camname').value.trim() || 'camera',
    smoothing: state.engine.smoothing,
    cued: false,
  };
  beep();
  setStatus('recStill', { s: STILL_S });
  updateButtons();
}

function stopRecording(complete) {
  const rec = state.rec;
  state.rec = null;
  $('rec-badge').hidden = true;
  updateButtons();
  if (!rec || !rec.rows.length) { setStatus('recEmpty'); return; }
  const name = `sable_measurements_${sanitize(rec.scene)}_${sanitize(rec.camera)}_smoothing-${rec.smoothing ? 'on' : 'off'}_${stamp()}.csv`;
  downloadBlob(new Blob([rowsToCSV(rec.rows)], { type: 'text/csv' }), name);
  beep();
  setTimeout(beep, 250);
  setStatus(complete ? 'recDone' : 'recStopped', { n: rec.rows.length, name });
}

function toggleSmoothing() {
  if (!state.engine || state.rec) return;
  state.engine.setParams({ smoothing: !state.engine.smoothing });
  setStatus(state.engine.smoothing ? 'smoothOnStatus' : 'smoothOffStatus');
  updateButtons();
}

function toggleFullscreen() {
  const stage = $('stage');
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  } else {
    const req = stage.requestFullscreen || stage.webkitRequestFullscreen;
    if (req) req.call(stage);
  }
}

let audio = null;
function beep() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = 880;
    g.gain.value = 0.15;
    o.connect(g);
    g.connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + 0.12);
  } catch { /* audio is optional */ }
}

function updateButtons() {
  const cam = state.running;
  const ready = state.learned && !state.busy;
  $('start').disabled = cam && !!state.stream;
  $('learn').disabled = !cam || state.busy;
  $('reset').disabled = !cam || state.busy;
  for (const id of ['sable', 'freeze', 'save', 'record']) $(id).disabled = !ready;
  $('smooth').disabled = !state.engine || !!state.rec;
  $('sable').textContent = t(state.sableOn ? 'sableOn' : 'sableOff');
  $('sable').setAttribute('aria-pressed', String(state.sableOn));
  $('freeze').textContent = t(state.frozen ? 'unfreeze' : 'freeze');
  $('freeze').setAttribute('aria-pressed', String(state.frozen));
  $('record').textContent = t(state.rec ? 'stopRecord' : 'record');
  $('record').setAttribute('aria-pressed', String(!!state.rec));
  const smoothing = state.engine ? state.engine.smoothing : true;
  $('smooth').textContent = t(smoothing ? 'smoothOff' : 'smoothOn');
  $('smooth').setAttribute('aria-pressed', String(!smoothing));
  $('smooth-warn').hidden = smoothing;
}

// ---------- wiring ----------
$('lang').addEventListener('click', () => {
  state.lang = state.lang === 'en' ? 'es' : 'en';
  localStorage.setItem('sable-lang', state.lang);
  applyLanguage();
});
$('start').addEventListener('click', () => startCamera());
$('camera').addEventListener('change', (e) => { if (state.rec) stopRecording(false); startCamera(e.target.value); });
$('learn').addEventListener('click', learnTable);
$('reset').addEventListener('click', resetAll);
$('sable').addEventListener('click', toggleSable);
$('freeze').addEventListener('click', toggleFreeze);
$('save').addEventListener('click', saveFrame);
$('record').addEventListener('click', toggleRecording);
$('smooth').addEventListener('click', toggleSmoothing);
$('full').addEventListener('click', toggleFullscreen);
$('camname').addEventListener('input', (e) => { e.target.dataset.edited = '1'; });
['dim', 'up', 'down', 'margin'].forEach((id) => $(id).addEventListener('input', applyParams));
['colour', 'outline', 'split', 'numbers'].forEach((id) => $(id).addEventListener('input', () => { if (state.frozen) render(); }));

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const el = e.target;
  if (el.closest?.('select, textarea') || (el.tagName === 'INPUT' && el.type === 'text')) return;
  const actions = { l: learnTable, s: toggleSable, f: toggleFreeze, p: saveFrame, r: toggleRecording, m: toggleSmoothing, v: toggleFullscreen };
  const fn = actions[e.key.toLowerCase()];
  if (fn) { e.preventDefault(); fn(); }
});

applyParams();
applyLanguage();

// Hooks for automated tests and debugging in the console.
window.__sable = { state, startCamera, learnTable, toggleSable, toggleFreeze, saveFrame, toggleRecording, toggleSmoothing };
