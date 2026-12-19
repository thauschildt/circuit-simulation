/*
 * app.js – User interface, drawing and interaction
 * ------------------------------------------------
 * Breadboard (original geometry):
 *   Cross center = no hole. The 4 holes at the arm ends (left,
 *   right, top, bottom) are connected internally. Components and jumpers
 *   are plugged into the space between two neighboring crosses.
 *
 *   The flat battery and the multimeters, in contrast, are *freely placeable*
 *   devices. They have terminals (golden contacts) to which cables
 *   are connected – just like to the holes of the board.
 */
(function () {
  'use strict';

  // Drawing area in "design pixels": P=160 yields exactly 6 crosses across
  // and 4 rows on 960x640 (or 4x6 on 640x960 in portrait orientation).
  const P = 160;             // Distance between two cross centers
  const ARM = 50;            // Arm length: hole is 50 px from the center
  const G = P - 2 * ARM;     // 60 px distance between the component terminals
  const OX = 90, OY = 90;    // Center of the first cross (0,0)
  const DIRS = ['L', 'R', 'T', 'B'];
  // Back side: 3x3 hole field per cross (corners, edge centers, center). The four
  // edge centers lie at the same positions as the front side holes.
  const BACK_GRID = ['TL', 'T', 'TR', 'L', 'C', 'R', 'BL', 'B', 'BR'];
  const ALL_HOLE_CODES = ['L', 'R', 'T', 'B', 'C', 'TL', 'TR', 'BL', 'BR'];
  const HOLE_OFFSET = {
    L: [-1, 0], R: [1, 0], T: [0, -1], B: [0, 1], C: [0, 0],
    TL: [-1, -1], TR: [1, -1], BL: [-1, 1], BR: [1, 1]
  };
  const BACK_EDGES = [
    ['TL', 'T'], ['T', 'TR'], ['L', 'C'], ['C', 'R'], ['BL', 'B'], ['B', 'BR'],
    ['TL', 'L'], ['L', 'BL'], ['T', 'C'], ['C', 'B'], ['TR', 'R'], ['R', 'BR']
  ];
  let viewScale = 1;         // Scaling of the breadboard to the window size
  let DW = 960, DH = 640;    // visible area in design pixels

  const NAMES = {
    battery: 'Flachbatterie', resistor: 'Widerstand', bulb: 'Glühlampe',
    switch: 'Schalter', jumper: 'Steckbrücke', cable: 'Kabel', multimeter: 'Multimeter'
  };
  const SLOT_TYPES = ['resistor', 'bulb', 'switch', 'jumper'];
  const DEVICE_TYPES = ['battery', 'multimeter'];

  const SETTINGS_KEY = 'stromkreis_labor_settings_v1';
  const ONBOARDING_KEY = 'stromkreis_labor_onboarding_v1';
  const DEFAULT_SETTINGS = {
    bulbVoltage: 4,
    bulbResistance: 50,
    resistorResistance: 100,
    batteryRi: 1,
    flowDir: 'electrons',
    showCurrents: false,
    showLabels: false
  };
  let settings = { ...DEFAULT_SETTINGS };
  let activeResistorValue = DEFAULT_SETTINGS.resistorResistance;

  function sanitizeSettings(raw) {
    const num = (v, min, max, fallback) => {
      const n = Number(v);
      return Number.isFinite(n) ? clamp(n, min, max) : fallback;
    };
    return {
      bulbVoltage: num(raw && raw.bulbVoltage, 0.5, 24, DEFAULT_SETTINGS.bulbVoltage),
      bulbResistance: num(raw && raw.bulbResistance, 1, 500, DEFAULT_SETTINGS.bulbResistance),
      resistorResistance: num(raw && raw.resistorResistance, 1, 500, DEFAULT_SETTINGS.resistorResistance),
      batteryRi: num(raw && raw.batteryRi, 0, 50, DEFAULT_SETTINGS.batteryRi),
      flowDir: raw && raw.flowDir === 'technical' ? 'technical' : 'electrons',
      showCurrents: Boolean(raw && raw.showCurrents),
      showLabels: Boolean(raw && raw.showLabels)
    };
  }
  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) settings = sanitizeSettings(JSON.parse(raw));
    } catch (_) {}
    activeResistorValue = settings.resistorResistance;
  }
  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (_) {}
  }
  function applySettingsUI() {
    const lf = document.getElementById('legend-flow');
    if (lf) {
      lf.innerHTML = '<i class="dot dot-flow"></i> '
        + (settings.flowDir === 'electrons' ? 'Elektronen (− → +)' : 'Strom (+ → −)');
    }
    const rv = document.getElementById('palette-resistor-val');
    if (rv) rv.textContent = fmtOhm(activeResistorValue);
    const rb = document.querySelector('.part[data-tool="resistor"]');
    if (rb) rb.title = NAMES.resistor + ' (' + fmtOhm(activeResistorValue) + ')';
  }

  // Local geometry of the device terminals (before rotation)
  const TERMS = {
    battery: {
      plus:  { x: -15.9, y: -22,   label: '+', ring: '#d64535' },
      minus: { x:   3.8, y: -29,   label: '−', ring: '#5c666e' }
    },
    multimeter: {
      com: { x: -40, y: 56, label: 'COM' },
      v:   { x:   0, y: 56, label: 'V/Ω/mA' },
      a10: { x:  40, y: 56, label: '10A' }
    }
  };
  const MM_MODES = [
    { id: 'V',   label: 'V',    angle: -Math.PI / 2 },
    { id: 'mA',  label: '200m', angle: 0 },
    { id: '10A', label: '10A',  angle: Math.PI / 2 },
    { id: 'ohm', label: 'Ω',    angle: Math.PI }
  ];
  const MM_LABEL = { V: 'V', mA: '200 mA', '10A': '10 A', ohm: 'Ω' };

  const canvas = document.getElementById('board');
  let ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1;

  let components = [];       // {id,type,orient,i,j,...}  (plug-in components)
  let devices = [];          // {id,type,x,y,rot,...}    (freely placeable)
  let connections = [];      // {id,a,b}  cable ends: hole or device terminal
  let nextId = 1;
  let sim = null;

  let selected = null;
  let boardSide = 'front';  // 'front' = 4 cross holes, 'back' = 3x3 hole field
  let connecting = null;     // Endpoint where the cable currently starts
  let cableDragStart = null; // for dragging from terminal to terminal
  let cableReplug = null;    // {id, end:'a'|'b', sx, sy, moved} - replug a cable end
  let longPress = null;      // {x, y, timer} - touch long press to delete
  let touchDeleteAt = 0;     // prevents double deletion via contextmenu
  let activeTool = null;
  let drag = null;
  let paletteDrag = null;
  let hoverEndpoint = null;
  let mouse = { x: -100, y: -100, inside: false };
  let toastTimer = null;

  // Undo / redo: complete circuit snapshots
  const HISTORY_LIMIT = 100;
  let undoStack = [];
  let redoStack = [];
  let historySuppressed = false;
  let lastHistoryKey = null;
  let lastHistoryTime = 0;

  /* ---------- Geometry ---------- */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fmtA = I => Math.abs(I) < 0.009 ? (Math.abs(I) * 1000).toFixed(0) + ' mA' : Math.abs(I).toFixed(2).replace('.', ',') + ' A';
  const fmtV = V => V.toFixed(1).replace('.', ',') + ' V';
  const fmtMV = V => V.toFixed(2).replace('.', ',') + ' V';
  const fmtOhm = R => (R >= 1000 ? (R / 1000).toFixed(1) + ' kΩ' : R.toFixed(0) + ' Ω');
  const normAngle = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

  function maxCross() {
    return {
      i: Math.max(1, Math.floor((DW - 45 - OX) / P)),
      j: Math.max(1, Math.floor((DH - 45 - OY) / P))
    };
  }
  function crossCenter(i, j) { return { x: OX + i * P, y: OY + j * P }; }
  function holePos(h) {
    const c = crossCenter(h.i, h.j);
    const o = HOLE_OFFSET[h.d] || HOLE_OFFSET.C;
    return { x: c.x + o[0] * ARM, y: c.y + o[1] * ARM };
  }
  const groupKey = h => h.i + ',' + h.j;
  function sameHole(a, b) { return a.i === b.i && a.j === b.j && a.d === b.d; }
  function frontProjectionHole(h) {
    if (DIRS.includes(h.d)) return h;
    const prefs = h.d === 'C' ? ['T', 'R', 'B', 'L']
      : h.d === 'TL' ? ['T', 'L']
      : h.d === 'TR' ? ['T', 'R']
      : h.d === 'BL' ? ['B', 'L'] : ['B', 'R'];
    const chosen = prefs.find(d => !holeOccupied({ i: h.i, j: h.j, d })) || prefs[0];
    return { i: h.i, j: h.j, d: chosen };
  }
  // On the front side there are only the four edge holes. Cables that are
  // plugged into middle/corner holes on the back side are drawn there at the nearest
  // free edge hole of the same cross group (electrically identical).
  function displayHole(h) {
    return (boardSide === 'front' && !DIRS.includes(h.d)) ? frontProjectionHole(h) : h;
  }
  function allHoles() {
    const m = maxCross(), out = [];
    const codes = boardSide === 'back' ? BACK_GRID : DIRS;
    for (let i = 0; i <= m.i; i++) for (let j = 0; j <= m.j; j++) for (const d of codes) out.push({ i, j, d });
    return out;
  }
  function holeAt(p) {
    let best = null, bd = Infinity;
    for (const h of allHoles()) {
      const q = holePos(h), d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < bd) { bd = d; best = h; }
    }
    return bd <= 17 ? best : null;
  }
  function holeOccupied(h) {
    return components.some(c => componentHoles(c).some(x => sameHole(x, h)));
  }
  function laneOf(s) { return s && (s.lane === -1 || s.lane === 1) ? s.lane : 0; }
  // On the front side, components in corner lanes (lane ±1) have no contact:
  // they are drawn only as ghosts and are not simulated.
  function isGhostComponent(c) { return boardSide === 'front' && laneOf(c) !== 0; }
  function sameSlot(a, b) {
    return a.orient === b.orient && a.i === b.i && a.j === b.j && laneOf(a) === laneOf(b);
  }
  function componentHoles(c) {
    const lane = laneOf(c);
    if (c.orient === 'h') {
      if (lane < 0) return [{ i: c.i, j: c.j, d: 'TR' }, { i: c.i + 1, j: c.j, d: 'TL' }];
      if (lane > 0) return [{ i: c.i, j: c.j, d: 'BR' }, { i: c.i + 1, j: c.j, d: 'BL' }];
      return [{ i: c.i, j: c.j, d: 'R' }, { i: c.i + 1, j: c.j, d: 'L' }];
    }
    if (lane < 0) return [{ i: c.i, j: c.j, d: 'BL' }, { i: c.i, j: c.j + 1, d: 'TL' }];
    if (lane > 0) return [{ i: c.i, j: c.j, d: 'BR' }, { i: c.i, j: c.j + 1, d: 'TR' }];
    return [{ i: c.i, j: c.j, d: 'B' }, { i: c.i, j: c.j + 1, d: 'T' }];
  }
  function slotCenter(s) {
    const lane = laneOf(s);
    return s.orient === 'h'
      ? { x: OX + (s.i + 0.5) * P, y: OY + s.j * P + lane * ARM }
      : { x: OX + s.i * P + lane * ARM, y: OY + (s.j + 0.5) * P };
  }
  const SNAP_RADIUS = 44;
  // Ghosts stay at their real corner lane position so that they do not jump
  // to a wrong pair of holes when switching sides.
  function displayCenter(c) {
    if (c.dragFree) return c.dragFree;
    return slotCenter(c);
  }
  function slotBaseKey(c) { return c.orient + ':' + c.i + ',' + c.j; }
  function slotBlockedByCable(s) {
    const hs = componentHoles(s);
    return hs.some(h => connections.some(w =>
      (w.a.kind === 'hole' && sameHole(w.a, h)) ||
      (w.b.kind === 'hole' && sameHole(w.b, h))));
  }
  // When switching to the front side (and after a middle lane is freed),
  // at most one corner component per gap moves up into the middle lane.
  function planFrontPromotions() {
    const occupied = new Set();
    const moves = [];
    components.forEach(c => {
      if (laneOf(c) === 0) return;
      const target = { orient: c.orient, i: c.i, j: c.j, lane: 0 };
      const k = slotBaseKey(target);
      if (occupied.has(k)) return;
      if (!slotFree(target, c.id)) return;
      occupied.add(k); moves.push(c);
    });
    return moves;
  }
  function promoteFrontComponents() {
    if (boardSide !== 'front') return false;
    const moves = planFrontPromotions();
    moves.forEach(c => { delete c.lane; });
    return moves.length > 0;
  }
  function nearestSlot(px, py, exceptId) {
    const m = maxCross();
    const hi = clamp(Math.round((px - OX) / P - 0.5), 0, m.i - 1);
    const hj = clamp(Math.round((py - OY) / P), 0, m.j);
    const vi = clamp(Math.round((px - OX) / P), 0, m.i);
    const vj = clamp(Math.round((py - OY) / P - 0.5), 0, m.j - 1);
    const lanes = boardSide === 'back' ? [-1, 0, 1] : [0];
    const cand = [];
    lanes.forEach(lane => {
      cand.push({ orient: 'h', i: hi, j: hj, lane });
      cand.push({ orient: 'v', i: vi, j: vj, lane });
    });
    cand.forEach(s => {
      s.center = slotCenter(s);
      s.dist = Math.hypot(px - s.center.x, py - s.center.y);
    });
    cand.sort((a, b) => a.dist - b.dist);
    return cand.find(s => slotFree(s, exceptId)) || cand[0];
  }
  function findComp(id) { return components.find(c => c.id === id); }
  function findDevice(id) { return devices.find(d => d.id === id); }
  function slotFree(s, exceptId) {
    // Each hole can hold at most one plug-in component (even across
    // orientation/lane boundaries); cables must not be plugged into the same hole
    // as a component. Multiple cables in the same hole are allowed.
    const hs = componentHoles(s);
    if (components.some(c => c.id !== exceptId &&
      componentHoles(c).some(x => hs.some(h => sameHole(x, h))))) return false;
    return !slotBlockedByCable(s);
  }

  /* ---------- Devices & cable ends ---------- */
  function deviceBox(d) {
    return d.type === 'battery'
      ? { x: -48, y: -36, w: 96, h: 70 }
      : { x: -60, y: -84, w: 120, h: 168 };
  }
  function rotateLocal(d, p) {
    const a = d.rot * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
    return { x: d.x + p.x * c - p.y * s, y: d.y + p.x * s + p.y * c };
  }
  function localOf(d, p) {
    const a = d.rot * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
    const dx = p.x - d.x, dy = p.y - d.y;
    return { x: dx * c + dy * s, y: -dx * s + dy * c };
  }
  function termPos(d, id) {
    const t = d && TERMS[d.type] && TERMS[d.type][id];
    return t ? rotateLocal(d, t) : null;
  }
  const holeEnd = h => ({ kind: 'hole', i: h.i, j: h.j, d: h.d });
  const termEnd = (devId, termId) => ({ kind: 'term', devId, termId });
  function sameEndpoint(a, b) {
    if (!a || !b || a.kind !== b.kind) return false;
    return a.kind === 'hole' ? sameHole(a, b) : a.devId === b.devId && a.termId === b.termId;
  }
  function endPos(e) {
    if (!e) return null;
    if (e.kind === 'hole') return holePos(displayHole(e));
    return termPos(findDevice(e.devId), e.termId);
  }
  function endNode(e) {
    return e.kind === 'hole' ? groupKey(e) : e.devId + ':' + e.termId;
  }
  function endValid(e) {
    if (!e) return false;
    if (e.kind === 'hole') return !holeOccupied(e);
    const d = findDevice(e.devId);
    return !!d && !!TERMS[d.type][e.termId];
  }
  function endpointAt(p) {
    for (let i = devices.length - 1; i >= 0; i--) {
      const d = devices[i];
      for (const id of Object.keys(TERMS[d.type])) {
        const q = termPos(d, id);
        if (q && Math.hypot(p.x - q.x, p.y - q.y) <= 12) return termEnd(d.id, id);
      }
    }
    const h = holeAt(p);
    return h ? holeEnd(h) : null;
  }

  function cableGeom(w, override) {
    const a = override && override.end === 'a' ? override.pos : (endPos(w.a) || { x: 0, y: 0 });
    const b = override && override.end === 'b' ? override.pos : (endPos(w.b) || { x: 0, y: 0 });
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
    const sag = Math.min(70, len * 0.14);
    return { a, c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + sag }, b };
  }
  function bez(g, t) {
    const m = 1 - t;
    return { x: m * m * g.a.x + 2 * m * t * g.c.x + t * t * g.b.x,
             y: m * m * g.a.y + 2 * m * t * g.c.y + t * t * g.b.y };
  }
  function sampleBezier(g, steps) {
    steps = steps || 40;
    const pts = [g.a], cum = [0];
    let len = 0;
    for (let i = 1; i <= steps; i++) {
      const p = bez(g, i / steps);
      len += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
      pts.push(p); cum.push(len);
    }
    return { pts, cum, len };
  }
  function pointAt(s, sampled) {
    const { pts, cum, len } = sampled;
    if (len <= 0) return pts[0];
    let d = ((s % len) + len) % len;
    let lo = 1, hi = cum.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < d) lo = mid + 1; else hi = mid; }
    const d0 = cum[lo - 1], d1 = cum[lo];
    const t = (d - d0) / ((d1 - d0) || 1);
    return { x: pts[lo - 1].x + (pts[lo].x - pts[lo - 1].x) * t,
             y: pts[lo - 1].y + (pts[lo].y - pts[lo - 1].y) * t };
  }
  function segmentSample(a, b) {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    return { pts: [a, b], cum: [0, len], len };
  }
  function drawFlow(sampled, current, now, hot) {
    const mag = Math.abs(current);
    if (mag <= 1e-5 || sampled.len <= 0) return;
    const SPACING = 26;
    const n = Math.max(1, Math.round(sampled.len / SPACING));
    const step = sampled.len / n;
    const speed = clamp(mag * 220, 0, 800);
    const dirSign = settings.flowDir === 'electrons' ? -1 : 1;
    const shift = (now / 1000) * speed * (current >= 0 ? 1 : -1) * dirSign;
    const col = hot ? '#fff3c4' : '#ffd83d';
    for (let i = 0; i < n; i++) {
      const p = pointAt(shift + i * step, sampled);
      ctx.beginPath(); ctx.arc(p.x, p.y, hot ? 4 : 3, 0, Math.PI * 2);
      ctx.fillStyle = col; ctx.shadowBlur = hot ? 10 : 5; ctx.shadowColor = col;
      ctx.fill(); ctx.shadowBlur = 0;
    }
  }
  function roundRect(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function lerpRGB(a, b, t) {
    t = clamp(t, 0, 1);
    return 'rgb(' + a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',') + ')';
  }
  function bulbTone(ratio) {
    const r = clamp(ratio, 0, 1.4);
    if (r < 0.45) return lerpRGB([120, 28, 8], [245, 105, 20], r / 0.45);
    if (r < 1) return lerpRGB([245, 105, 20], [255, 224, 130], (r - 0.45) / 0.55);
    return lerpRGB([255, 224, 130], [255, 252, 232], (r - 1) / 0.4);
  }
  function goldPost(x, y, r, ring) {
    const g = ctx.createRadialGradient(x - 2, y - 2, 1, x, y, r + 1);
    g.addColorStop(0, '#fff4c2'); g.addColorStop(0.5, '#d9ad3c'); g.addColorStop(1, '#7d5c12');
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = g; ctx.fill();
    if (ring) { ctx.strokeStyle = ring; ctx.lineWidth = 2; ctx.stroke(); }
    else { ctx.strokeStyle = '#6b5210'; ctx.lineWidth = 1; ctx.stroke(); }
  }

  /* ---------- Undo / redo ---------- */
  function currentSnapshot() {
    return JSON.stringify({ components, devices, connections, nextId });
  }
  function updateHistoryButtons() {
    const u = document.getElementById('btn-undo');
    const r = document.getElementById('btn-redo');
    if (u) u.disabled = undoStack.length === 0;
    if (r) r.disabled = redoStack.length === 0;
  }
  function pushHistorySnapshot(snap) {
    if (historySuppressed) return;
    undoStack.push(snap);
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack = [];
    lastHistoryKey = null;
    updateHistoryButtons();
  }
  function pushHistory() {
    if (historySuppressed) return;
    pushHistorySnapshot(currentSnapshot());
  }
  // For sliders: treat several consecutive input events as a single step.
  function pushHistoryCoalesced(key) {
    if (historySuppressed) return;
    const now = Date.now();
    if (lastHistoryKey === key && now - lastHistoryTime < 1000) {
      lastHistoryTime = now;
      return;
    }
    lastHistoryKey = key;
    lastHistoryTime = now;
    undoStack.push(currentSnapshot());
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack = [];
    updateHistoryButtons();
  }
  function restoreSnapshot(snap) {
    const s = JSON.parse(snap);
    components = Array.isArray(s.components) ? s.components : [];
    devices = Array.isArray(s.devices) ? s.devices : [];
    connections = Array.isArray(s.connections) ? s.connections : [];
    nextId = Number.isFinite(s.nextId) ? s.nextId : 1;
    selected = null; connecting = null; cableDragStart = null; cableReplug = null;
    drag = null; hoverEndpoint = null; activeTool = null; cancelLongPress();
    lastHistoryKey = null;
    updateTools(); recompute();
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(currentSnapshot());
    restoreSnapshot(undoStack.pop());
    updateHistoryButtons();
    toast('Rückgängig');
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(currentSnapshot());
    restoreSnapshot(redoStack.pop());
    updateHistoryButtons();
    toast('Wiederholen');
  }

  /* ---------- Model ---------- */
  function addComponent(type, px, py) {
    const s = nearestSlot(px, py);
    if (!slotFree(s)) { toast('Dieser Platz ist schon belegt.'); return null; }
    pushHistory();
    const c = { id: 'c' + nextId++, type, orient: s.orient, i: s.i, j: s.j };
    if (laneOf(s)) c.lane = laneOf(s);
    if (type === 'resistor') c.resistance = activeResistorValue;
    if (type === 'bulb') { c.resistance = settings.bulbResistance; c.nominalVoltage = settings.bulbVoltage; }
    if (type === 'switch') c.closed = true;
    components.push(c);
    selected = { kind: 'component', id: c.id };
    recompute();
    return c;
  }
  function addDevice(type, px, py) {
    pushHistory();
    const hx = type === 'multimeter' ? 62 : 50;
    const hy = type === 'multimeter' ? 90 : 46;
    const d = { id: 'd' + nextId++, type, x: clamp(px, hx, DW - hx), y: clamp(py, hy, DH - hy), rot: 0 };
    if (type === 'battery') d.voltage = 4.5;
    else d.mode = 'V';
    devices.push(d);
    selected = { kind: 'device', id: d.id };
    recompute();
    return d;
  }
  function addCable(a, b) {
    if (!a || !b || sameEndpoint(a, b) || !endValid(a) || !endValid(b)) return;
    const exists = connections.some(w =>
      (sameEndpoint(w.a, a) && sameEndpoint(w.b, b)) || (sameEndpoint(w.a, b) && sameEndpoint(w.b, a)));
    if (exists) { toast('Diese Buchsen / Löcher sind schon verbunden.'); return; }
    pushHistory();
    connections.push({ id: 'w' + nextId++, a: { ...a }, b: { ...b } });
    recompute();
  }
  function deleteSelected() {
    if (!selected) return;
    pushHistory();
    if (selected.kind === 'component') {
      const c = findComp(selected.id);
      const hs = c ? componentHoles(c) : [];
      components = components.filter(x => x.id !== selected.id);
      if (hs.length) connections = connections.filter(w => !hs.some(h =>
        (w.a.kind === 'hole' && sameHole(w.a, h)) || (w.b.kind === 'hole' && sameHole(w.b, h))));
    } else if (selected.kind === 'device') {
      devices = devices.filter(d => d.id !== selected.id);
      // Remove all cables from the device's terminals
      connections = connections.filter(w =>
        !(w.a.kind === 'term' && w.a.devId === selected.id) &&
        !(w.b.kind === 'term' && w.b.devId === selected.id));
    } else {
      connections = connections.filter(w => w.id !== selected.id);
    }
    selected = null; cableReplug = null;
    if (promoteFrontComponents()) { /* move a component into the freed middle lane */ }
    recompute();
  }
  function loadExample() {
    historySuppressed = true;
    components = []; connections = []; devices = []; nextId = 1;
    selected = null; connecting = null; cableDragStart = null; cableReplug = null; activeTool = null;

    const s = addComponent('switch', crossCenter(2, 1).x + P / 2, crossCenter(2, 1).y);
    s.closed = true;
    addComponent('bulb', crossCenter(2, 2).x + P / 2, crossCenter(2, 2).y);
    // Instead of short cables: jumpers between neighboring crosses
    addComponent('jumper', slotCenter({ orient: 'h', i: 1, j: 1 }).x, slotCenter({ orient: 'h', i: 1, j: 1 }).y);
    addComponent('jumper', slotCenter({ orient: 'v', i: 3, j: 1 }).x, slotCenter({ orient: 'v', i: 3, j: 1 }).y);

    const b = addDevice('battery', 60, 250);
    b.rot = 1; // terminals to the right
    const m = addDevice('multimeter', 700, 300);
    m.mode = 'V';

    addCable(termEnd(b.id, 'plus'),  holeEnd({ i: 0, j: 1, d: 'T' }));
    addCable(termEnd(b.id, 'minus'), holeEnd({ i: 1, j: 1, d: 'L' }));
    addCable(holeEnd({ i: 0, j: 1, d: 'T' }), holeEnd({ i: 2, j: 2, d: 'L' }));
    // Multimeter in parallel with the bulb (voltage measurement)
    addCable(termEnd(m.id, 'com'), holeEnd({ i: 2, j: 2, d: 'B' }));
    addCable(termEnd(m.id, 'v'),   holeEnd({ i: 3, j: 2, d: 'B' }));

    selected = null;
    historySuppressed = false;
    recompute();
  }
  function recompute() {
    // Ghost components (back side corner lanes on the front side) sit on the
    // board without contact and are therefore not included in the simulation.
    const activeComponents = components.filter(c => !isGhostComponent(c));
    const cs = activeComponents.map(c => {
      const hs = componentHoles(c);
      return { ...c, nodes: [groupKey(hs[0]), groupKey(hs[1])] };
    });
    devices.forEach(d => {
      const node = id => d.id + ':' + id;
      if (d.type === 'battery') {
        cs.push({ id: d.id, type: 'battery', voltage: d.voltage,
                  internalResistance: settings.batteryRi,
                  nodes: [node('plus'), node('minus')] });
      } else {
        const pair = d.mode === '10A' ? ['com', 'a10'] : ['com', 'v'];
        cs.push({ id: d.id, type: 'multimeter', mmMode: d.mode, blown: Boolean(d.blown),
                  nodes: [node(pair[0]), node(pair[1])] });
      }
    });
    const ws = connections.map(w => ({ ...w, aNode: endNode(w.a), bNode: endNode(w.b) }));
    sim = CircuitSolver.solve(cs, ws);

    // Bulbs blow when more than 150% of their nominal voltage is applied.
    // Afterwards they are open (no conductance) and must be replaced.
    const blownBulbs = [];
    activeComponents.forEach(c => {
      if (c.type !== 'bulb' || c.blown) return;
      const r = sim.components[c.id];
      const nom = c.nominalVoltage || settings.bulbVoltage;
      if (r && Math.abs(r.voltage) > 1.5 * nom + 1e-6) {
        c.blown = true;
        const cc = cs.find(x => x.id === c.id);
        if (cc) cc.blown = true;
        blownBulbs.push(c);
      }
    });

    // Overload in the mA range: the fuse blows (> 400 mA).
    // Afterwards the mA branch is open; all other ranges remain usable.
    let blownNow = false;
    devices.forEach(d => {
      if (d.type !== 'multimeter' || d.mode !== 'mA' || d.blown) return;
      const r = sim.components[d.id];
      if (r && Math.abs(r.current) > 0.4) {
        d.blown = true;
        const cc = cs.find(x => x.id === d.id);
        if (cc) cc.blown = true;
        blownNow = true;
      }
    });
    if (blownNow || blownBulbs.length) {
      sim = CircuitSolver.solve(cs, ws);
      if (blownBulbs.length) {
        toast('Glühlampe durchgebrannt (über 150 % der Nennspannung) – bitte entfernen und durch eine neue ersetzen.');
      }
      if (blownNow) {
        toast('Multimeter überlastet: mA-Sicherung durchgebrannt (> 400 mA). '
          + 'Der mA-Bereich zeigt jetzt 0 mA – bitte das Gerät durch ein neues ersetzen.');
      }
    }

    // Block ohmmeters on components that are under voltage: to do this, the
    // voltage at the test terminals is checked without the internal ohmmeter source.
    // Only when both test terminals are connected and there is an external
    // voltage source (battery) can a foreign voltage be present.
    devices.forEach(d => { if (d.type === 'multimeter' && d.mode !== 'ohm') d.energized = false; });
    const ohmDevs = devices.filter(d => d.type === 'multimeter' && d.mode === 'ohm');
    if (ohmDevs.length) {
      const probe = cs.map(c => {
        const dev = ohmDevs.find(d => d.id === c.id);
        return dev ? { id: c.id, type: 'resistor', resistance: 1e9, nodes: c.nodes } : c;
      });
      const psim = CircuitSolver.solve(probe, ws);
      const hasBattery = devices.some(d => d.type === 'battery');
      const termWired = (devId, termId) => connections.some(w =>
        (w.a.kind === 'term' && w.a.devId === devId && w.a.termId === termId) ||
        (w.b.kind === 'term' && w.b.devId === devId && w.b.termId === termId));
      ohmDevs.forEach(d => {
        const pr = psim.components[d.id];
        const bothConnected = termWired(d.id, 'com') && termWired(d.id, 'v');
        const energized = !!(hasBattery && bothConnected && pr && Math.abs(pr.voltage) > 0.05);
        const was = d.energized;
        d.energized = energized;
        if (energized && !was) {
          toast('⚠ Widerstandsmessung gesperrt: Das Bauteil steht unter Spannung.');
        }
      });
    } else {
      devices.forEach(d => { if (d.type === 'multimeter') d.energized = false; });
    }

    // Hole currents of the crosses (only hole groups on the board). On the front side
    // they correspond to the four cross arms; on the back side the currents on
    // the horizontal/vertical connections of the 3x3 field are derived from them.
    sim.arms = {};
    sim.injections = {};
    function inject(h, amount, forcedArm) {
      const key = h.i + ',' + h.j;
      if (!sim.injections[key]) sim.injections[key] = {};
      sim.injections[key][h.d] = (sim.injections[key][h.d] || 0) + amount;
      const fd = forcedArm || (DIRS.includes(h.d) ? h.d : frontProjectionHole(h).d);
      if (!sim.arms[key]) sim.arms[key] = { L: 0, R: 0, T: 0, B: 0 };
      sim.arms[key][fd] += amount;
    }
    activeComponents.forEach(c => {
      const I = sim.components[c.id] ? sim.components[c.id].current : 0;
      if (Math.abs(I) <= 1e-9) return;
      const hs = componentHoles(c);
      if (laneOf(c)) {
        // Corner lanes are projected into the middle lane for sim.arms.
        const arms = c.orient === 'h' ? ['R', 'L'] : ['B', 'T'];
        inject(hs[0], -I, arms[0]);
        inject(hs[1], I, arms[1]);
      } else {
        inject(hs[0], -I);
        inject(hs[1], I);
      }
    });
    connections.forEach(w => {
      const I = sim.wires[w.id] ? sim.wires[w.id].current : 0;
      if (Math.abs(I) <= 1e-9) return;
      if (w.a.kind === 'hole') inject(w.a, -I);
      if (w.b.kind === 'hole') inject(w.b, I);
    });
    // Back side: currents on a spanning tree of the 3x3 field. Each edge
    // carries the sum of all injections in its subtree (node rule).
    sim.backFlows = {};
    Object.keys(sim.injections).forEach(key => {
      const inj = sim.injections[key];
      const g = d => inj[d] || 0;
      const top = g('T') + g('TL') + g('TR');
      const bottom = g('B') + g('BL') + g('BR');
      sim.backFlows[key] = [
        { from: 'TL', to: 'T', I: g('TL') },
        { from: 'TR', to: 'T', I: g('TR') },
        { from: 'T',  to: 'C', I: top },
        { from: 'L',  to: 'C', I: g('L') },
        { from: 'R',  to: 'C', I: g('R') },
        { from: 'BL', to: 'B', I: g('BL') },
        { from: 'BR', to: 'B', I: g('BR') },
        { from: 'B',  to: 'C', I: bottom }
      ];
    });

    updatePanel();
  }

  /* ---------- Hit tests ---------- */
  function hitComponent(p) {
    for (let i = components.length - 1; i >= 0; i--) {
      const c = components[i], s = displayCenter(c);
      const w = c.orient === 'h' ? G * 0.95 : G * 0.68;
      const h = c.orient === 'h' ? G * 0.68 : G * 0.95;
      if (Math.abs(p.x - s.x) <= w / 2 && Math.abs(p.y - s.y) <= h / 2) return c;
    }
    return null;
  }
  function hitCable(p) {
    for (let i = connections.length - 1; i >= 0; i--) {
      const g = cableGeom(connections[i]);
      for (let s = 0; s <= 20; s++) {
        const q = bez(g, s / 20);
        if (Math.hypot(p.x - q.x, p.y - q.y) <= 7) return connections[i];
      }
    }
    return null;
  }
  // Click near a cable end -> that end can be replugged.
  function cableEndHit(p) {
    for (let i = connections.length - 1; i >= 0; i--) {
      const w = connections[i];
      const a = endPos(w.a), b = endPos(w.b);
      if (a && Math.hypot(p.x - a.x, p.y - a.y) <= 16) return { w, end: 'a' };
      if (b && Math.hypot(p.x - b.x, p.y - b.y) <= 16) return { w, end: 'b' };
    }
    return null;
  }
  function hitDevice(p) {
    for (let i = devices.length - 1; i >= 0; i--) {
      const d = devices[i], l = localOf(d, p), b = deviceBox(d), m = 8;
      if (l.x >= b.x - m && l.x <= b.x + b.w + m && l.y >= b.y - m && l.y <= b.y + b.h + m) return d;
    }
    return null;
  }
  function hitDial(d, p) {
    if (!d || d.type !== 'multimeter') return null;
    const l = localOf(d, p);
    if (Math.hypot(l.x, l.y - 4) <= 27) return { l, ang: Math.atan2(l.y - 4, l.x) };
    return null;
  }

  /* ---------- Drawing ---------- */
  function drawHole(h, outer, inner) {
    const p = holePos(h);
    ctx.beginPath(); ctx.arc(p.x, p.y, 5.2, 0, Math.PI * 2);
    ctx.fillStyle = outer; ctx.fill();
    ctx.beginPath(); ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = inner; ctx.fill();
  }

  function drawBoard(now) {
    const isBack = boardSide === 'back';
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    ctx.fillStyle = '#e7ecef'; ctx.fillRect(0, 0, DW, DH);
    const m = 14;
    roundRect(m, m, DW - 2 * m, DH - 2 * m, 14);
    const bg = ctx.createLinearGradient(0, m, 0, DH - m);
    bg.addColorStop(0, '#dfe6eb'); bg.addColorStop(1, '#ccd7de');
    ctx.fillStyle = bg; ctx.fill();
    ctx.strokeStyle = '#aebdc7'; ctx.lineWidth = 2; ctx.stroke();

    const mx = maxCross();
    for (let i = 0; i <= mx.i; i++) {
      for (let j = 0; j <= mx.j; j++) {
        const c = crossCenter(i, j);
        if (!isBack) {
          // Front side: connection marking about 15% narrower than before (9 → 7,65).
          ctx.strokeStyle = 'rgba(38,48,54,.82)'; ctx.lineWidth = 7.65; ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(c.x - ARM, c.y); ctx.lineTo(c.x + ARM, c.y);
          ctx.moveTo(c.x, c.y - ARM); ctx.lineTo(c.x, c.y + ARM);
          ctx.stroke();
          for (const d of DIRS) drawHole({ i, j, d }, '#6b7982', '#313d45');
          if (sim && sim.arms) {
            const arms = sim.arms[i + ',' + j];
            if (arms) for (const d of DIRS) {
              const I = arms[d];
              if (Math.abs(I) <= 1e-5) continue;
              drawFlow(segmentSample(holePos({ i, j, d }), c), I, now,
                       Math.abs(I) > CircuitSolver.SHORT_LIMIT);
            }
          }
        } else {
          // Back side: 3x3 hole field with horizontal and vertical connections
          // between adjacent holes (50% narrower than before: 8 → 4).
          ctx.strokeStyle = 'rgba(38,48,54,.82)'; ctx.lineWidth = 4; ctx.lineCap = 'round';
          ctx.beginPath();
          for (const [a, b] of BACK_EDGES) {
            const pa = holePos({ i, j, d: a }), pb = holePos({ i, j, d: b });
            ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y);
          }
          ctx.stroke();
          for (const d of BACK_GRID) drawHole({ i, j, d }, '#6b7982', '#313d45');
          if (sim && sim.backFlows) {
            const flows = sim.backFlows[i + ',' + j];
            if (flows) for (const f of flows) {
              if (Math.abs(f.I) <= 1e-5) continue;
              drawFlow(segmentSample(holePos({ i, j, d: f.from }), holePos({ i, j, d: f.to })),
                       f.I, now, Math.abs(f.I) > CircuitSolver.SHORT_LIMIT);
            }
          }
        }
      }
    }
  }

  function drawCable(w, now, override) {
    const g = cableGeom(w, override);
    const cur = sim && sim.wires[w.id] ? sim.wires[w.id].current : 0;
    const mag = Math.abs(cur), hot = mag > CircuitSolver.SHORT_LIMIT, flowing = mag > 1e-5;

    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(g.a.x, g.a.y); ctx.quadraticCurveTo(g.c.x, g.c.y, g.b.x, g.b.y);
    ctx.strokeStyle = '#7e241b'; ctx.lineWidth = 8; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(g.a.x, g.a.y); ctx.quadraticCurveTo(g.c.x, g.c.y, g.b.x, g.b.y);
    ctx.strokeStyle = hot ? '#ff5a2a' : flowing ? '#e0503f' : '#c0392b';
    ctx.lineWidth = 5; ctx.shadowBlur = hot ? 16 : 0; ctx.shadowColor = '#ff7a1a';
    ctx.stroke(); ctx.shadowBlur = 0;

    [g.a, g.b].forEach(p => {
      ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#2b343b'; ctx.fill();
      ctx.beginPath(); ctx.arc(p.x - 1, p.y - 1, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = '#77838b'; ctx.fill();
    });
    if (flowing) drawFlow(sampleBezier(g), cur, now, hot);
    if (selected && selected.kind === 'wire' && selected.id === w.id) {
      ctx.beginPath(); ctx.moveTo(g.a.x, g.a.y); ctx.quadraticCurveTo(g.c.x, g.c.y, g.b.x, g.b.y);
      ctx.strokeStyle = 'rgba(22,119,184,.5)'; ctx.lineWidth = 13; ctx.stroke();
    }
  }

  function drawPost(p, color) {
    const g = ctx.createRadialGradient(p.x - 1.5, p.y - 1.5, 1, p.x, p.y, 6);
    g.addColorStop(0, '#fff'); g.addColorStop(0.45, color); g.addColorStop(1, '#5d666d');
    ctx.beginPath(); ctx.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = g; ctx.fill(); ctx.strokeStyle = '#3c454b'; ctx.lineWidth = 1; ctx.stroke();
  }

  // Notice badge in screen coordinates; stays visible at the top edge.
  function drawBadgePill(text, cx, topY, opt) {
    opt = opt || {};
    const font = opt.font || 'bold 11px system-ui, sans-serif';
    const h = opt.h || 18;
    ctx.font = font;
    const bw = ctx.measureText(text).width + 14;
    const bx = clamp(cx - bw / 2, 6, Math.max(6, DW - bw - 6));
    const by = clamp(topY, 6, Math.max(6, DH - h - 6));
    roundRect(bx, by, bw, h, opt.r || 9);
    ctx.fillStyle = opt.bg || '#1677b8'; ctx.fill();
    if (opt.stroke) { ctx.strokeStyle = opt.stroke; ctx.lineWidth = 1; ctx.stroke(); }
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, bx + bw / 2, by + h / 2 + 0.5);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    return { x: bx, y: by, w: bw, h };
  }

  /* ---------- Plug-in components ---------- */
  const RESISTOR_BAND_COLORS = [
    '#1a1a1a', // 0 black
    '#7b4a2a', // 1 brown
    '#c8372d', // 2 red
    '#e07b24', // 3 orange
    '#e8c627', // 4 yellow
    '#2e9b4f', // 5 green
    '#2f61b5', // 6 blue
    '#7d4a9e', // 7 violet
    '#8b9297', // 8 gray
    '#f5f2e8'  // 9 white
  ];
  const RESISTOR_GOLD = '#c9a227';
  function resistorBandColors(value) {
    const r = Math.max(1, Number(value) || 1);
    // 4-band code: two significant digits, multiplier, gold tolerance.
    let exp = Math.floor(Math.log10(r)) - 1;
    let mant = Math.round(r / Math.pow(10, exp));
    if (mant >= 100) { mant = Math.round(mant / 10); exp += 1; }
    if (mant < 10) { mant *= 10; exp -= 1; }
    const digit = n => RESISTOR_BAND_COLORS[clamp(Math.floor(n), 0, 9)];
    const mult = exp < 0 ? RESISTOR_GOLD : RESISTOR_BAND_COLORS[clamp(exp, 0, 9)];
    return [digit(mant / 10), digit(mant % 10), mult, RESISTOR_GOLD];
  }
  function drawBody(c, now, res) {
    const L = -G / 2, R = G / 2;
    const t0 = { x: L, y: 0 }, t1 = { x: R, y: 0 };
    roundRect(L + 3, -18, G - 6, 36, 5);
    const bg = ctx.createLinearGradient(0, -18, 0, 18);
    bg.addColorStop(0, '#f6f2e6'); bg.addColorStop(1, '#ded8c4');
    ctx.fillStyle = bg; ctx.fill(); ctx.strokeStyle = '#a79e88'; ctx.lineWidth = 1.3; ctx.stroke();

    if (c.type === 'resistor') {
      const bw = 23, bh = 15;
      roundRect(-bw / 2, -bh / 2, bw, bh, 6.5);
      const bg = ctx.createLinearGradient(0, -bh / 2, 0, bh / 2);
      bg.addColorStop(0, '#ecd6a0'); bg.addColorStop(0.5, '#e4c88b'); bg.addColorStop(1, '#c9a869');
      ctx.fillStyle = bg; ctx.fill();
      const bands = resistorBandColors(c.resistance);
      const bandCenters = [-7.6, -4.4, -1.2, 6.8];
      ctx.save();
      roundRect(-bw / 2, -bh / 2, bw, bh, 6.5);
      ctx.clip();
      bands.forEach((col, i) => {
        const bx = bandCenters[i] - 1.3;
        ctx.fillStyle = col; ctx.fillRect(bx, -bh / 2, 2.6, bh);
        ctx.strokeStyle = 'rgba(60,48,24,.28)'; ctx.lineWidth = 0.6;
        ctx.strokeRect(bx, -bh / 2, 2.6, bh);
      });
      ctx.restore();
      roundRect(-bw / 2, -bh / 2, bw, bh, 6.5);
      ctx.strokeStyle = '#9a7c42'; ctx.lineWidth = 1.1; ctx.stroke();
      ctx.strokeStyle = '#89939a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(t0.x, 0); ctx.lineTo(-bw / 2, 0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(bw / 2, 0); ctx.lineTo(t1.x, 0); ctx.stroke();
      drawPost(t0, '#89939a'); drawPost(t1, '#89939a');
    } else if (c.type === 'bulb') {
      const gy = -8;
      const blown = !!c.blown;
      const ratio = Math.abs(res && res.voltage || 0) / (c.nominalVoltage || settings.bulbVoltage);
      const on = !blown && ratio > 0.05;
      const tone = bulbTone(ratio);
      if (on) {
        const gl = ctx.createRadialGradient(0, gy, 1, 0, gy, 34 + ratio * 22);
        gl.addColorStop(0, 'rgba(255,240,170,' + clamp(ratio * 0.85, 0, 0.92) + ')');
        gl.addColorStop(0.5, 'rgba(255,170,80,' + clamp(ratio * 0.3, 0, 0.45) + ')');
        gl.addColorStop(1, 'rgba(255,140,60,0)');
        ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(0, gy, 34 + ratio * 22, 0, Math.PI * 2); ctx.fill();
      }
      roundRect(-9, 3, 18, 11, 2);
      ctx.fillStyle = blown ? '#6f767a' : '#9aa4aa'; ctx.fill();
      ctx.strokeStyle = '#606a70'; ctx.lineWidth = 1; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, gy, 12, 0, Math.PI * 2);
      if (blown) {
        const dark = ctx.createRadialGradient(-3, gy - 3, 1, 0, gy, 13);
        dark.addColorStop(0, '#565e63'); dark.addColorStop(1, '#24292c');
        ctx.fillStyle = dark; ctx.fill();
      } else {
        ctx.fillStyle = on ? tone : 'rgba(225,232,235,.7)'; ctx.fill();
      }
      ctx.strokeStyle = blown ? '#30363a' : '#8d9aa2'; ctx.lineWidth = 1.3; ctx.stroke();
      if (blown) {
        // Cracks in the glass
        ctx.strokeStyle = '#d4dde1'; ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(-8, -13); ctx.lineTo(-2, -7); ctx.lineTo(-6, -2); ctx.lineTo(-1, 2);
        ctx.moveTo(-2, -7); ctx.lineTo(4, -12);
        ctx.moveTo(7, 1); ctx.lineTo(3, -4); ctx.lineTo(6, -9);
        ctx.stroke();
        // Blown filament (two separate ends)
        ctx.strokeStyle = '#a59b8d'; ctx.lineWidth = 2; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-5, 4); ctx.lineTo(-3, -2); ctx.lineTo(-1, 1);
        ctx.moveTo(5, 4); ctx.lineTo(3, -1); ctx.lineTo(2, -5);
        ctx.stroke(); ctx.lineCap = 'butt';
      } else {
        ctx.strokeStyle = on ? (ratio > 0.75 ? '#fff3b0' : '#ffb347') : '#9aa4aa'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-5, 5); ctx.lineTo(-2, -6); ctx.lineTo(2, 5); ctx.lineTo(5, -6); ctx.stroke();
      }
      ctx.strokeStyle = '#89939a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(t0.x, 0); ctx.lineTo(-9, 8); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(t1.x, 0); ctx.lineTo(9, 8); ctx.stroke();
      drawPost(t0, '#89939a'); drawPost(t1, '#89939a');
    } else if (c.type === 'switch') {
      drawPost(t0, '#89939a'); drawPost(t1, '#89939a');
      const a = -G / 4, b = G / 4;
      ctx.strokeStyle = '#3c464c'; ctx.lineWidth = 4.5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(t0.x, 0); ctx.lineTo(a, 0); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(b, 0); ctx.lineTo(t1.x, 0); ctx.stroke();
      [a, b].forEach(x => {
        ctx.beginPath(); ctx.arc(x, 0, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = '#6d767d'; ctx.fill();
      });
      const ex = c.closed ? b : b - 4, ey = c.closed ? 0 : -22;
      ctx.strokeStyle = c.closed ? '#3c464c' : '#2c5f8a'; ctx.lineWidth = 4.5;
      ctx.beginPath(); ctx.moveTo(a, 0); ctx.lineTo(ex, ey); ctx.stroke();
    } else if (c.type === 'jumper') {
      const arc = { a: t0, c: { x: 0, y: -24 }, b: t1 };
      ctx.beginPath(); ctx.moveTo(t0.x, 0); ctx.quadraticCurveTo(arc.c.x, arc.c.y, t1.x, 0);
      ctx.strokeStyle = '#17456e'; ctx.lineWidth = 8; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(t0.x, 0); ctx.quadraticCurveTo(arc.c.x, arc.c.y, t1.x, 0);
      ctx.strokeStyle = '#2c6fa8'; ctx.lineWidth = 5; ctx.stroke();
      drawPost(t0, '#1c4a73'); drawPost(t1, '#1c4a73');
      const I = res ? res.current : 0;
      drawFlow(sampleBezier(arc), I, now, Math.abs(I) > CircuitSolver.SHORT_LIMIT);
    }
  }
  function dummyOf(type) {
    return {
      type, orient: 'h', voltage: 4.5,
      resistance: type === 'bulb' ? settings.bulbResistance : activeResistorValue,
      closed: true, nominalVoltage: settings.bulbVoltage
    };
  }
  function drawComponent(c, now) {
    const s = displayCenter(c);
    const ghost = isGhostComponent(c);
    const res = (!ghost && sim && sim.components[c.id])
      ? sim.components[c.id] : { current: 0, voltage: 0, power: 0 };
    ctx.save();
    ctx.translate(s.x, s.y); if (c.orient === 'v') ctx.rotate(Math.PI / 2);
    if (ghost) ctx.globalAlpha = 0.38;
    drawBody(c, now, res);
    if (ghost) {
      ctx.globalAlpha = 1;
      ctx.save(); ctx.setLineDash([6, 4]);
      roundRect(-G / 2, -21, G, 42, 8);
      ctx.strokeStyle = 'rgba(65,81,92,.8)'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.restore();
    }
    if (selected && selected.kind === 'component' && selected.id === c.id) {
      ctx.save(); ctx.setLineDash([5, 4]);
      roundRect(-G / 2, -21, G, 42, 8);
      ctx.strokeStyle = '#1677b8'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
    }
    ctx.restore();

    if (!ghost && (settings.showLabels || c.type === 'resistor') && !(c.type === 'bulb' && c.blown)) {
      ctx.font = 'bold 10px system-ui, sans-serif';
      let txt;
      if (c.type === 'bulb') {
        const ratio = Math.abs(res.voltage || 0) / (c.nominalVoltage || settings.bulbVoltage);
        txt = 'Lampe ' + (ratio > 0.75 ? '· hell' : ratio > 0.05 ? '· schwach' : '');
      } else {
        txt = c.type === 'resistor' ? fmtOhm(c.resistance)
          : c.type === 'switch' ? 'Schalter ' + (c.closed ? 'zu' : 'offen')
          : 'Steckbrücke';
      }
      const tw = ctx.measureText(txt).width + 8;
      if (c.type === 'resistor' && c.orient === 'v') {
        const rx = (s.x + 24 + tw <= DW - 6) ? (s.x + 24) : (s.x - 24 - tw);
        roundRect(rx, s.y - 7, tw, 14, 4);
        ctx.fillStyle = 'rgba(238,243,246,.88)'; ctx.fill();
        ctx.fillStyle = '#41515c'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(txt, rx + tw / 2, s.y);
      } else {
        const below = s.y + (c.orient === 'v' ? 42 : 34);
        roundRect(s.x - tw / 2, below - 1, tw, 14, 4);
        ctx.fillStyle = 'rgba(238,243,246,.88)'; ctx.fill();
        ctx.fillStyle = '#41515c'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText(txt, s.x, below);
      }
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }

    if (sim && sim.closed && !(c.type === 'bulb' && c.blown) && Math.abs(res.current) > 1e-5) {
      const hot = sim.short && Math.abs(res.current) > CircuitSolver.SHORT_LIMIT;
      if (hot || settings.showCurrents) {
        const text = hot ? '⚠ Kurzschluss' : fmtA(res.current);
        drawBadgePill(text, s.x, s.y - (c.orient === 'v' ? 52 : 42),
          { bg: hot ? '#d64535' : '#1677b8' });
      }
    }
  }

  /* ---------- Freely placeable devices ---------- */
  function meterText(d, res) {
    if (d.energized) return '⚠ U aktiv';
    const mode = d.mode;
    const r = res && res.reading !== undefined ? res.reading : 0;
    if (mode === 'V') return fmtMV(Math.abs(r) < 0.005 ? 0 : r);
    if (mode === 'mA') {
      if (d.blown) return '0 mA';
      // 200 mA range exceeded (r.reading is already in mA),
      // but the fuse is still intact: typical meter overflow display.
      if (Math.abs(r) > 200 + 1e-9) return '1   .';
      const v = Math.abs(r) < 0.05 ? 0 : r;
      return (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)).replace('.', ',') + ' mA';
    }
    if (mode === '10A') {
      const v = Math.abs(r) < 0.005 ? 0 : r;
      return v.toFixed(2).replace('.', ',') + ' A';
    }
    if (!isFinite(r) || r > 1e6) return 'OL';
    return r < 10 ? r.toFixed(1).replace('.', ',') + ' Ω' : fmtOhm(r);
  }
  function drawBatteryBody(d) {
    // Golden terminal tabs: protrude from the top at about 30°
    // and point from the outside inward (the negative terminal is slightly longer than the positive one).
    function drawTab(id, bx, by, len, ang) {
      ctx.save();
      ctx.translate(bx, by); ctx.rotate(ang);
      const gTab = ctx.createLinearGradient(0, -5, 0, 5);
      gTab.addColorStop(0, '#a67b19'); gTab.addColorStop(0.35, '#ffe896');
      gTab.addColorStop(0.7, '#d9ad3c'); gTab.addColorStop(1, '#7d5c10');
      roundRect(-3, -5, len + 5, 10, 3);
      ctx.fillStyle = gTab; ctx.fill();
      ctx.strokeStyle = '#6b4e0d'; ctx.lineWidth = 1; ctx.stroke();
      ctx.restore();
      const t = TERMS.battery[id];
      const hot = connecting && connecting.kind === 'term' && connecting.devId === d.id && connecting.termId === id
        || hoverEndpoint && hoverEndpoint.kind === 'term' && hoverEndpoint.devId === d.id && hoverEndpoint.termId === id;
      goldPost(t.x, t.y, hot ? 7 : 5.5, hot ? '#1677b8' : t.ring);
    }
    drawTab('plus', -35, -11, 22, -Math.PI / 6);
    drawTab('minus', 35, -11, 36, -Math.PI * 5 / 6);

    // Black box
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.32)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    roundRect(-38, -14, 76, 48, 4);
    const g = ctx.createLinearGradient(0, -14, 0, 34);
    g.addColorStop(0, '#2a2f34'); g.addColorStop(0.45, '#181b1f'); g.addColorStop(1, '#090b0d');
    ctx.fillStyle = g; ctx.fill();
    ctx.restore();
    roundRect(-38, -14, 76, 48, 4);
    ctx.strokeStyle = '#050607'; ctx.lineWidth = 1.5; ctx.stroke();

    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold 14px system-ui'; ctx.fillStyle = '#f2e8cc';
    ctx.fillText(fmtV(d.voltage), 0, 10);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  }
  function drawMeterBody(d, res, now) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.30)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 5;
    roundRect(-60, -84, 120, 168, 10);
    const g = ctx.createLinearGradient(0, -84, 0, 84);
    g.addColorStop(0, '#4a5157'); g.addColorStop(0.5, '#323940'); g.addColorStop(1, '#20262b');
    ctx.fillStyle = g; ctx.fill();
    ctx.restore();
    roundRect(-60, -84, 120, 168, 10);
    ctx.strokeStyle = '#13171a'; ctx.lineWidth = 1.5; ctx.stroke();
    roundRect(-54, -78, 108, 156, 7);
    ctx.fillStyle = '#373f45'; ctx.fill(); ctx.strokeStyle = '#1b2024'; ctx.lineWidth = 1; ctx.stroke();

    // Display
    roundRect(-46, -72, 92, 30, 4);
    ctx.fillStyle = '#cfe0c4'; ctx.fill(); ctx.strokeStyle = '#8a9c80'; ctx.lineWidth = 1; ctx.stroke();
    const lcdWarn = d.energized || (d.blown && d.mode === 'mA');
    ctx.font = (d.energized ? 'bold 14px' : 'bold 18px')
      + ' ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillStyle = lcdWarn ? '#c0392b' : '#1d2b1a';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(meterText(d, res), 40, -57);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

    // Rotary switch with four detent positions
    const dc = { x: 0, y: 4 };
    MM_MODES.forEach(m => {
      const lx = dc.x + Math.cos(m.angle) * 29, ly = dc.y + Math.sin(m.angle) * 29;
      const faulty = m.id === 'mA' && d.blown;
      ctx.beginPath(); ctx.arc(lx, ly, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = faulty ? '#d64535' : '#a8b2b8'; ctx.fill();
      ctx.font = 'bold 9px system-ui';
      ctx.fillStyle = faulty ? '#ff8172' : '#dce6e8';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const tx = lx + Math.cos(m.angle) * 9, ty = ly + Math.sin(m.angle) * 9;
      ctx.fillText(m.label, tx, ty);
      if (faulty) {
        ctx.strokeStyle = '#d64535'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(tx - 12, ty + 6); ctx.lineTo(tx + 12, ty - 6); ctx.stroke();
      }
    });
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const kg = ctx.createRadialGradient(-6, -2, 1, dc.x, dc.y, 23);
    kg.addColorStop(0, '#9aa3a9'); kg.addColorStop(1, '#515a61');
    ctx.beginPath(); ctx.arc(dc.x, dc.y, 21, 0, Math.PI * 2);
    ctx.fillStyle = kg; ctx.fill(); ctx.strokeStyle = '#1b2125'; ctx.lineWidth = 1.5; ctx.stroke();
    const cur = MM_MODES.find(m => m.id === d.mode) || MM_MODES[0];
    ctx.strokeStyle = '#f2f5f5'; ctx.lineWidth = 3.5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(dc.x, dc.y);
    ctx.lineTo(dc.x + Math.cos(cur.angle) * 17, dc.y + Math.sin(cur.angle) * 17);
    ctx.stroke(); ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.arc(dc.x, dc.y, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = '#2b3237'; ctx.fill();

    // Terminals COM / V/Ω/mA / 10A
    for (const id of Object.keys(TERMS.multimeter)) {
      const t = TERMS.multimeter[id];
      const hot = connecting && connecting.kind === 'term' && connecting.devId === d.id && connecting.termId === id
        || hoverEndpoint && hoverEndpoint.kind === 'term' && hoverEndpoint.devId === d.id && hoverEndpoint.termId === id;
      goldPost(t.x, t.y, hot ? 9.5 : 8, hot ? '#1677b8' : '#6b5210');
      ctx.font = 'bold 9px system-ui'; ctx.fillStyle = '#e2eaea';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(t.label, t.x, t.y + 13);
    }
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  }
  function drawDevice(d, now) {
    const res = sim && sim.components[d.id] ? sim.components[d.id] : null;
    ctx.save();
    ctx.translate(d.x, d.y); ctx.rotate(d.rot * Math.PI / 2);
    if (d.type === 'battery') drawBatteryBody(d);
    else drawMeterBody(d, res, now);
    if (selected && selected.kind === 'device' && selected.id === d.id) {
      ctx.save(); ctx.setLineDash([5, 4]);
      const b = deviceBox(d);
      roundRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8, 10);
      ctx.strokeStyle = '#1677b8'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
    }
    ctx.restore();

    if (d.type === 'multimeter' && (d.blown || d.energized)) {
      const labels = [];
      if (d.blown) labels.push('⚠ mA-Sicherung defekt');
      if (d.energized) labels.push('⚠ Bauteil unter Spannung');
      const bodyTop = d.y - (d.rot % 2 === 0 ? 84 : 60);
      const bh = 19, gap = 4;
      let top = bodyTop - 25 - (labels.length - 1) * (bh + gap);
      if (top < 6) top = 6;
      labels.forEach((text, idx) => {
        drawBadgePill(text, d.x, top + idx * (bh + gap), {
          font: 'bold 10px system-ui, sans-serif', h: bh, r: 5,
          bg: '#d64535', stroke: '#8e2318'
        });
      });
    }

    if (d.type === 'battery') {
      const batteryHot = sim && sim.short && (!res || Math.abs(res.current) > CircuitSolver.SHORT_LIMIT);
      const topY = d.y - (d.rot === 0 ? 46 : d.rot === 2 ? 38 : 42);
      if (batteryHot) {
        for (let i = 0; i < 5; i++) {
          const ph = ((now / 1000) * 0.28 + i / 5) % 1;
          const sx = d.x + Math.sin(ph * 7 + i) * 9, sy = topY - 4 - ph * 55;
          ctx.beginPath(); ctx.arc(sx, sy, 4 + ph * 11, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(80,88,94,' + ((1 - ph) * 0.34).toFixed(3) + ')'; ctx.fill();
        }
      }
      const cur = sim && sim.closed && res ? res.current : 0;
      const hot = sim && sim.short && Math.abs(cur) > CircuitSolver.SHORT_LIMIT;
      const showBadge = sim && sim.closed && res && Math.abs(cur) > 1e-5 && (hot || settings.showCurrents);
      const bh = 18, th = 17, gap = 6;
      const totalH = (batteryHot ? th : 0) + (showBadge ? (batteryHot ? gap : 0) + bh : 0);
      let y = topY - 4 - totalH;
      if (y < 6) y = 6;
      if (batteryHot) {
        ctx.beginPath();
        ctx.moveTo(d.x, y); ctx.lineTo(d.x + 10, y + th); ctx.lineTo(d.x - 10, y + th); ctx.closePath();
        ctx.fillStyle = '#d64535'; ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = 'bold 13px system-ui';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('!', d.x, y + 11);
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        y += th + gap;
      }
      if (showBadge) {
        drawBadgePill(hot ? '⚠ Kurzschluss' : fmtA(cur), d.x, y,
          { bg: hot ? '#d64535' : '#1677b8' });
      }
    }
  }

  function drawPreview() {
    if (connecting) {
      const a = endPos(connecting);
      const end = hoverEndpoint ? endPos(hoverEndpoint) : { x: mouse.x, y: mouse.y };
      if (a && end) {
        ctx.save(); ctx.setLineDash([6, 5]);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(end.x, end.y);
        ctx.strokeStyle = '#1677b8'; ctx.lineWidth = 3; ctx.stroke(); ctx.restore();
      }
    }
    if (activeTool === 'cable' && hoverEndpoint) {
      const t = endPos(hoverEndpoint);
      if (t) {
        ctx.beginPath(); ctx.arc(t.x, t.y, 13, 0, Math.PI * 2);
        ctx.strokeStyle = endValid(hoverEndpoint) ? '#1677b8' : '#d64535';
        ctx.lineWidth = 2; ctx.stroke();
      }
    }
    if (activeTool && SLOT_TYPES.includes(activeTool) && mouse.inside && !paletteDrag) {
      const s = nearestSlot(mouse.x, mouse.y), ctr = slotCenter(s);
      ctx.save(); ctx.globalAlpha = 0.55; ctx.translate(ctr.x, ctr.y);
      if (s.orient === 'v') ctx.rotate(Math.PI / 2);
      drawBody(dummyOf(activeTool), 0, { voltage: 0, current: 0, power: 0 });
      ctx.restore();
    }
  }
  function render(now) {
    drawBoard(now);
    components.forEach(c => drawComponent(c, now));
    devices.forEach(d => drawDevice(d, now));
    // Cables are drawn in the foreground – even over the battery and multimeter.
    connections.forEach(w => drawCable(w, now,
      cableReplug && cableReplug.moved && cableReplug.id === w.id
        ? { end: cableReplug.end, pos: { x: mouse.x, y: mouse.y } } : null));
    drawPreview();
    requestAnimationFrame(render);
  }

  /* ---------- Panel ---------- */
  function updatePanel() {
    const statusText = document.getElementById('status-text');
    statusText.textContent = sim && sim.short ? 'Kurzschluss erkannt – Verbindung trennen!' : 'Bereit';

    const list = document.getElementById('part-list');
    const items = components.map(c => ({ ref: c, kind: 'component' }))
      .concat(devices.map(d => ({ ref: d, kind: 'device' })));
    if (!items.length) {
      list.innerHTML = '<p class="empty">Noch keine Bauteile.</p>';
    } else {
      list.innerHTML = items.map(({ ref: x, kind }) => {
        let detail, id = x.id;
        if (kind === 'device') {
          if (x.type === 'battery') detail = fmtV(x.voltage);
          else {
            const r = sim && sim.components[x.id];
            detail = MM_LABEL[x.mode] + ' · ' + meterText(x, r)
              + (x.blown ? ' · ⚠ mA defekt' : '')
              + (x.energized ? ' · ⚠ unter Spannung' : '');
          }
        } else if (isGhostComponent(x)) {
          detail = x.type === 'bulb' && x.blown
            ? 'durchgebrannt · inaktiv, nur Rückseite'
            : 'inaktiv, nur Rückseite';
        } else if (x.type === 'resistor') detail = fmtOhm(x.resistance);
        else if (x.type === 'switch') detail = x.closed ? 'geschlossen' : 'offen';
        else if (x.type === 'jumper') detail = '';
        else if (x.type === 'bulb') {
          if (x.blown) detail = 'durchgebrannt · ersetzen';
          else {
            const r = sim && sim.components[x.id];
            const ratio = r ? Math.abs(r.voltage) / (x.nominalVoltage || settings.bulbVoltage) : 0;
            detail = ratio > 0.05 ? fmtA(r.current) + ' · ' + Math.round(ratio * 100) + '% Nennspannung' : 'kein Strom';
          }
        } else detail = '';
        const sel = selected && selected.id === id ? ' selected' : '';
        const fault = x.type === 'bulb' && x.blown ? ' fault' : '';
        return '<div class="list-item' + sel + fault + '" data-id="' + id + '" data-kind="' + kind + '"><b>' + NAMES[x.type] + '</b><span>' + detail + '</span></div>';
      }).join('');
      list.querySelectorAll('.list-item').forEach(el => el.addEventListener('click', () => {
        selected = { kind: el.dataset.kind, id: el.dataset.id };
        connecting = null; activeTool = null; updateTools(); updatePanel();
      }));
    }
    updateProperties();
  }
  function updateProperties() {
    const box = document.getElementById('properties'), content = document.getElementById('prop-content');
    if (!selected) { box.classList.add('hidden'); delete content.dataset.selKey; return; }
    box.classList.remove('hidden');

    const selKey = selected.kind + ':' + selected.id;
    const active = document.activeElement;
    if (active && active.tagName === 'INPUT' && active.type === 'range'
      && content.contains(active) && content.dataset.selKey === selKey) {
      const valEl = active.previousElementSibling && active.previousElementSibling.querySelector('.prop-value');
      if (valEl) {
        valEl.textContent = active.dataset.prop === 'voltage'
          ? fmtV(parseFloat(active.value))
          : fmtOhm(parseFloat(active.value));
      }
      return;
    }
    content.dataset.selKey = selKey;

    if (selected.kind === 'wire') {
      const w = connections.find(x => x.id === selected.id);
      if (!w) { box.classList.add('hidden'); return; }
      content.innerHTML = '<div class="prop-row"><strong>Kabel</strong></div>';
      return;
    }

    if (selected.kind === 'device') {
      const d = findDevice(selected.id);
      if (!d) { box.classList.add('hidden'); return; }
      let html = '<div class="prop-row"><strong>' + NAMES[d.type] + '</strong></div>';
      if (d.type === 'battery') {
        html += '<div class="prop-row"><label>Spannung <span class="prop-value">' + fmtV(d.voltage) + '</span></label>'
          + '<input type="range" min="1.5" max="12" step="1.5" value="' + d.voltage + '" data-prop="voltage"></div>';
      } else {
        const r = sim && sim.components[d.id];
        html += '<div class="prop-row"><label>Messbereich</label><div class="mode-grid">'
          + MM_MODES.map(m => '<button class="btn' + (d.mode === m.id ? ' on' : '') + (m.id === 'mA' && d.blown ? ' fault' : '')
            + '" data-mm="' + m.id + '">' + m.label + '</button>').join('')
          + '</div></div>'
          + '<div class="prop-row"><label>Anzeige</label><div class="meter-reading">'
          + meterText(d, r) + '</div></div>'
          + (d.blown ? '<div class="prop-row"><div class="meter-fault">⚠ <strong>Überlastung:</strong> '
            + 'Im mA-Bereich flossen mehr als 400 mA – die Sicherung ist durchgebrannt. '
            + 'Der mA-Bereich ist außer Betrieb und zeigt 0 mA. V, 10 A und Ω funktionieren weiter. '
            + 'Dieses Gerät löschen und ein neues Multimeter setzen.</div></div>' : '')
          + (d.energized ? '<div class="prop-row"><div class="meter-fault">⚠ <strong>Widerstandsmessung gesperrt:</strong> '
            + 'Das Bauteil steht unter Spannung. Eine Ohm-Messung ist nur an spannungsfreien Bauteilen möglich. '
            + 'Spannung entfernen und erneut messen.</div></div>' : '');
      }
      html += '<div class="prop-row"><label>Ausrichtung <span class="prop-value">' + ['Anschlüsse oben', 'Anschlüsse rechts', 'Anschlüsse unten', 'Anschlüsse links'][d.rot] + '</span></label>'
        + '<div class="rot-row"><button class="btn" data-rot="-1" title="Gegen Uhrzeigersinn drehen">↺</button>'
        + '<button class="btn" data-rot="1" title="Im Uhrzeigersinn drehen">↻</button></div></div>';
      content.innerHTML = html;
      const rng = content.querySelector('input[data-prop="voltage"]');
      if (rng) rng.addEventListener('input', () => {
        pushHistoryCoalesced('dev:' + d.id + ':voltage');
        d.voltage = parseFloat(rng.value); recompute();
      });
      content.querySelectorAll('[data-mm]').forEach(b => b.addEventListener('click', () => {
        if (d.mode !== b.dataset.mm) pushHistory();
        d.mode = b.dataset.mm; recompute(); updatePanel();
      }));
      content.querySelectorAll('[data-rot]').forEach(b => b.addEventListener('click', () => {
        pushHistory();
        d.rot = (d.rot + parseInt(b.dataset.rot, 10) + 4) % 4; updatePanel();
      }));
      return;
    }

    const c = findComp(selected.id);
    if (!c) { box.classList.add('hidden'); return; }
    let html = '<div class="prop-row"><strong>' + NAMES[c.type] + '</strong></div>';
    if (c.type === 'resistor') html += '<div class="prop-row"><label>Widerstand <span class="prop-value">' + fmtOhm(c.resistance) + '</span></label><input type="range" min="1" max="' + Math.max(200, Math.ceil(c.resistance)) + '" step="1" value="' + c.resistance + '" data-prop="resistance"></div>';
    else if (c.type === 'bulb') {
      if (c.blown) {
        html += '<div class="prop-row"><div class="meter-fault">⚠ <strong>Glühlampe durchgebrannt:</strong> '
          + 'Sie war mehr als 150 % der Nennspannung ausgesetzt. Entferne sie und setze eine neue Glühlampe ein.</div></div>';
      } else {
        const curNom = c.nominalVoltage || settings.bulbVoltage;
        const baseChoices = [1.5, 2.5, 4, 6, 9, 12];
        const choices = baseChoices.includes(curNom) ? baseChoices : baseChoices.concat([curNom]).sort((a, b) => a - b);
        html += '<div class="prop-row"><label>Widerstand <span class="prop-value">' + fmtOhm(c.resistance) + '</span></label><input type="range" min="1" max="' + Math.max(200, Math.ceil(c.resistance)) + '" step="1" value="' + c.resistance + '" data-prop="resistance"></div>'
          + '<div class="prop-row"><label>Nennspannung</label><select data-prop="nominalVoltage">'
          + choices.map(v => '<option value="' + v + '"' + (Math.abs(v - curNom) < 1e-9 ? ' selected' : '') + '>' + fmtV(v) + '</option>').join('')
          + '</select></div>';
      }
    }
    else if (c.type === 'switch') html += '<div class="prop-row"><label>Zustand <span class="prop-value">' + (c.closed ? 'zu' : 'offen') + '</span></label><button class="btn" id="prop-toggle" style="width:100%">' + (c.closed ? 'Öffnen' : 'Schließen') + '</button></div>';
    content.innerHTML = html;
    content.querySelectorAll('input[type=range]').forEach(inp => inp.addEventListener('input', () => {
      pushHistoryCoalesced('comp:' + c.id + ':' + inp.dataset.prop);
      c[inp.dataset.prop] = parseFloat(inp.value);
      if (c.type === 'resistor' && inp.dataset.prop === 'resistance') {
        activeResistorValue = c.resistance;
        applySettingsUI();
      }
      recompute();
    }));
    const nomSel = content.querySelector('select[data-prop="nominalVoltage"]');
    if (nomSel) nomSel.addEventListener('change', () => {
      pushHistory();
      c.nominalVoltage = parseFloat(nomSel.value);
      recompute();
    });
    const tog = document.getElementById('prop-toggle');
    if (tog) tog.addEventListener('click', () => {
      pushHistory();
      c.closed = !c.closed; recompute();
    });
  }
  function updateTools() {
    document.querySelectorAll('.part').forEach(el => el.classList.toggle('active', el.dataset.tool === activeTool));
    canvas.style.cursor = activeTool ? 'crosshair'
      : (hoverEndpoint ? 'pointer' : 'default');
  }
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
  }
  function pos(e) {
    const r = canvas.getBoundingClientRect();
    // Convert the mouse position to design pixels (the board is drawn with viewScale).
    return { x: (e.clientX - r.left) / viewScale, y: (e.clientY - r.top) / viewScale };
  }
  function overCanvas(e) {
    const r = canvas.getBoundingClientRect();
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  }

  /* ---------- Interaction: canvas ---------- */
  function cancelLongPress() {
    if (longPress) clearTimeout(longPress.timer);
    longPress = null;
  }
  function armLongPress(sel, e) {
    if (e.pointerType !== 'touch') return;
    cancelLongPress();
    const x = e.clientX, y = e.clientY;
    const timer = setTimeout(() => {
      longPress = null; touchDeleteAt = Date.now();
      selected = sel; connecting = null; activeTool = null;
      drag = null; cableReplug = null;
      updateTools(); deleteSelected();
      toast('Per Langklick gelöscht.');
    }, 550);
    longPress = { x, y, timer };
  }
  canvas.addEventListener('pointerdown', e => {
    if (paletteDrag) return;
    const p = pos(e); mouse = { ...p, inside: true };

    // Clicking a device (e.g. the rotary switch) ends the cable tool.
    // Terminals are exempt so that plugging in still works.
    if (activeTool === 'cable') {
      const dev = hitDevice(p);
      const epHere = endpointAt(p);
      if (dev && (!epHere || hitDial(dev, p))) {
        activeTool = null; connecting = null; cableDragStart = null;
        hoverEndpoint = null; updateTools(); updatePanel();
      }
    }

    if (activeTool === 'cable') {
      const ep = endpointAt(p);
      if (ep) {
        if (!endValid(ep)) { toast('Hier steckt ein Bauteil – Kabel in ein freies Loch derselben Gruppe stecken.'); return; }
        if (connecting && !sameEndpoint(connecting, ep)) {
          addCable(connecting, ep); connecting = null; cableDragStart = null;
        } else if (connecting && sameEndpoint(connecting, ep)) {
          connecting = null; cableDragStart = null; updatePanel();
        } else {
          connecting = ep; selected = null; updatePanel();
          cableDragStart = { endpoint: ep, sx: p.x, sy: p.y };
        }
      } else {
        connecting = null; cableDragStart = null; selected = null; updatePanel();
      }
      return;
    }

    // Placement tool: clicking an existing object ends the tool.
    if (activeTool && (SLOT_TYPES.includes(activeTool) || DEVICE_TYPES.includes(activeTool))) {
      if (hitComponent(p) || hitCable(p) || hitDevice(p)) {
        activeTool = null; updateTools();
      } else if (SLOT_TYPES.includes(activeTool)) {
        addComponent(activeTool, p.x, p.y); return;
      } else {
        addDevice(activeTool, p.x, p.y); return;
      }
    }

    // Click a multimeter's rotary switch -> change range
    for (let i = devices.length - 1; i >= 0; i--) {
      const d = devices[i], hit = hitDial(d, p);
      if (hit) {
        let best = MM_MODES[0], bd = Infinity;
        MM_MODES.forEach(m => {
          const diff = Math.abs(normAngle(hit.ang - m.angle));
          if (diff < bd) { bd = diff; best = m; }
        });
        if (d.mode !== best.id) pushHistory();
        d.mode = best.id; selected = { kind: 'device', id: d.id };
        connecting = null; recompute(); updatePanel();
        return;
      }
    }

    // Grab a cable end and drag it to another terminal / hole.
    const endHit = cableEndHit(p);
    if (endHit) {
      selected = { kind: 'wire', id: endHit.w.id }; connecting = null; hoverEndpoint = null;
      cableReplug = { id: endHit.w.id, end: endHit.end, sx: p.x, sy: p.y, moved: false };
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* synthesized events */ }
      armLongPress({ kind: 'wire', id: endHit.w.id }, e);
      updatePanel(); return;
    }

    const d = hitDevice(p);
    if (d) {
      selected = { kind: 'device', id: d.id }; connecting = null; hoverEndpoint = null;
      drag = { kind: 'device', id: d.id, dx: p.x - d.x, dy: p.y - d.y, sx: p.x, sy: p.y, moved: false, historyBefore: currentSnapshot() };
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* synthesized events */ }
      armLongPress({ kind: 'device', id: d.id }, e);
      updatePanel(); return;
    }

    const c = hitComponent(p);
    if (c) {
      const s = displayCenter(c);
      selected = { kind: 'component', id: c.id }; connecting = null;
      const snapBefore = currentSnapshot();
      c.dragFree = null;
      drag = { kind: 'component', id: c.id, dx: p.x - s.x, dy: p.y - s.y, sx: p.x, sy: p.y, moved: false, wasGhost: isGhostComponent(c), free: { ...s }, historyBefore: snapBefore };
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* synthesized events */ }
      armLongPress({ kind: 'component', id: c.id }, e);
      updatePanel(); return;
    }
    const w = hitCable(p);
    if (w) {
      selected = { kind: 'wire', id: w.id }; connecting = null;
      armLongPress({ kind: 'wire', id: w.id }, e);
      updatePanel(); return;
    }
    selected = null; connecting = null; updatePanel();
  });

  canvas.addEventListener('pointermove', e => {
    if (longPress && Math.hypot(e.clientX - longPress.x, e.clientY - longPress.y) > 8) cancelLongPress();
    const p = pos(e); mouse = { ...p, inside: true };
    hoverEndpoint = (activeTool === 'cable' || cableReplug) ? endpointAt(p) : null;
    if (cableReplug && Math.hypot(p.x - cableReplug.sx, p.y - cableReplug.sy) > 3) {
      cableReplug.moved = true;
    }
    if (!activeTool && !drag) {
      canvas.style.cursor = cableReplug
        ? (cableReplug.moved ? 'grabbing' : 'grab')
        : (cableEndHit(p) ? 'grab' : 'default');
    }
    if (drag) {
      if (drag.kind === 'device') {
        const d = findDevice(drag.id);
        if (d) {
          if (Math.hypot(p.x - drag.sx, p.y - drag.sy) > 3) drag.moved = true;
          if (drag.moved) {
            const hx = d.type === 'multimeter' ? 62 : 50;
            const hy = d.type === 'multimeter' ? 90 : 46;
            d.x = clamp(p.x - drag.dx, hx, DW - hx);
            d.y = clamp(p.y - drag.dy, hy, DH - hy);
          }
        }
      } else {
        const c = findComp(drag.id);
        if (c) {
          if (Math.hypot(p.x - drag.sx, p.y - drag.sy) > 3) drag.moved = true;
          if (drag.moved) {
            const free = { x: p.x - drag.dx, y: p.y - drag.dy };
            drag.free = free;
            if (drag.wasGhost) {
              // The ghost follows the cursor but remains a ghost until it is dropped validly.
              // On the front side, the middle lane is the only valid lane.
              c.dragFree = free;
            } else {
              const s = nearestSlot(free.x, free.y, c.id), ctr = slotCenter(s);
              if (Math.hypot(free.x - ctr.x, free.y - ctr.y) <= SNAP_RADIUS && slotFree(s, c.id)) {
                c.orient = s.orient; c.i = s.i; c.j = s.j;
                if (laneOf(s)) c.lane = laneOf(s); else delete c.lane;
                c.dragFree = null;
              } else {
                c.dragFree = free;
              }
            }
          }
        }
      }
    }
  });

  canvas.addEventListener('pointerup', e => {
    cancelLongPress();
    if (paletteDrag) return;
    const p = pos(e);
    if (activeTool === 'cable') {
      if (cableDragStart && cableDragStart.endpoint) {
        const ep = endpointAt(p);
        if (ep && !sameEndpoint(cableDragStart.endpoint, ep)) {
          if (endValid(ep)) { addCable(cableDragStart.endpoint, ep); connecting = null; }
          else toast('Hier steckt ein Bauteil – Kabel in ein freies Loch derselben Gruppe stecken.');
        }
      }
      cableDragStart = null;
      return;
    }
    if (cableReplug) {
      if (cableReplug.moved) {
        const w = connections.find(x => x.id === cableReplug.id);
        const ep = endpointAt(p);
        if (w && ep && endValid(ep)) {
          const other = cableReplug.end === 'a' ? w.b : w.a;
          if (sameEndpoint(other, ep)) {
            toast('Das Kabel steckt an beiden Enden schon dort.');
          } else {
            const dup = connections.some(x => x.id !== w.id &&
              ((sameEndpoint(x.a, ep) && sameEndpoint(x.b, other))
                || (sameEndpoint(x.b, ep) && sameEndpoint(x.a, other))));
            if (dup) toast('Diese Löcher / Buchsen sind schon verbunden.');
            else {
              pushHistory();
              w[cableReplug.end] = { ...ep };
              recompute();
              toast('Kabelende umgesteckt.');
            }
          }
        } else {
          toast('Das Kabelende muss in einem freien Loch oder einer Buchse enden.');
        }
      }
      cableReplug = null;
      return;
    }
    if (drag) {
      if (drag.kind === 'device') {
        if (drag.moved) {
          pushHistorySnapshot(drag.historyBefore);
          updatePanel();
        }
      } else {
        const c = findComp(drag.id);
        if (c && !drag.moved && c.type === 'switch' && !drag.wasGhost) {
          pushHistory();
          c.closed = !c.closed; recompute();
        }
        if (c && drag.moved && drag.wasGhost) {
          // Only drop the ghost on a free middle-lane spot; otherwise revert.
          const free = drag.free || displayCenter(c);
          const s = nearestSlot(free.x, free.y, c.id), ctr = slotCenter(s);
          const valid = Math.hypot(free.x - ctr.x, free.y - ctr.y) <= SNAP_RADIUS
            && slotFree(s, c.id);
          if (valid) {
            pushHistorySnapshot(drag.historyBefore);
            c.orient = s.orient; c.i = s.i; c.j = s.j;
            if (laneOf(s)) c.lane = laneOf(s); else delete c.lane;
            c.dragFree = null;
            promoteFrontComponents();
            recompute();
          } else {
            c.dragFree = null;
            updatePanel();
          }
        } else if (c && drag.moved) {
          pushHistorySnapshot(drag.historyBefore);
          const free = drag.free || displayCenter(c);
          const s = nearestSlot(free.x, free.y, c.id);
          if (slotFree(s, c.id)) {
            c.orient = s.orient; c.i = s.i; c.j = s.j;
            if (laneOf(s)) c.lane = laneOf(s); else delete c.lane;
          }
          c.dragFree = null;
          promoteFrontComponents();
          recompute();
        }
      }
      drag = null;
    }
  });
  canvas.addEventListener('pointerleave', () => { mouse.inside = false; hoverEndpoint = null; cancelLongPress(); });
  canvas.addEventListener('pointercancel', () => { cancelLongPress(); drag = null; cableReplug = null; });

  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (Date.now() - touchDeleteAt < 800) return; // touch long press has already deleted
    const p = pos(e);
    const d = hitDevice(p);
    if (d) { selected = { kind: 'device', id: d.id }; deleteSelected(); return; }
    const c = hitComponent(p);
    if (c) { selected = { kind: 'component', id: c.id }; deleteSelected(); return; }
    const w = hitCable(p);
    if (w) { selected = { kind: 'wire', id: w.id }; deleteSelected(); }
  });

  /* ---------- Interaction: palette (click or drag with correct size) ---------- */
  function drawGhostInto(el, type, orient) {
    const g = el.getContext('2d');
    g.clearRect(0, 0, el.width, el.height);
    const old = ctx; ctx = g;
    ctx.save();
    ctx.translate(el.width / 2, el.height / 2);
    if (orient === 'v') ctx.rotate(Math.PI / 2);
    drawBody(dummyOf(type), 0, { voltage: 0, current: 0, power: 0 });
    ctx.restore();
    ctx = old;
  }
  function drawDeviceGhost(el, type) {
    const g = el.getContext('2d');
    g.clearRect(0, 0, el.width, el.height);
    const old = ctx; ctx = g;
    ctx.save(); ctx.translate(el.width / 2, el.height / 2);
    const d = { type, rot: 0, voltage: 4.5, mode: 'V' };
    if (type === 'battery') drawBatteryBody(d);
    else drawMeterBody(d, null, 0);
    ctx.restore();
    ctx = old;
  }
  function makeGhost(type) {
    const el = document.createElement('canvas');
    if (DEVICE_TYPES.includes(type)) {
      el.width = type === 'multimeter' ? 132 : 112;
      el.height = type === 'multimeter' ? 188 : 98;
    } else {
      el.width = 96; el.height = 72;
    }
    el._ox = el.width * viewScale / 2; el._oy = el.height * viewScale / 2;
    el.style.cssText = 'position:fixed;pointer-events:none;z-index:50;opacity:.92;'
      + 'width:' + (el.width * viewScale) + 'px;height:' + (el.height * viewScale) + 'px;';
    el._orient = 'h';
    document.body.appendChild(el);
    if (DEVICE_TYPES.includes(type)) drawDeviceGhost(el, type);
    else drawGhostInto(el, type, 'h');
    return el;
  }
  function moveGhost(e) {
    if (!paletteDrag || !paletteDrag.ghost) return;
    let x = e.clientX, y = e.clientY;
    if (SLOT_TYPES.includes(paletteDrag.tool) && overCanvas(e)) {
      const p = pos(e), s = nearestSlot(p.x, p.y);
      if (paletteDrag.ghost._orient !== s.orient) {
        drawGhostInto(paletteDrag.ghost, paletteDrag.tool, s.orient);
        paletteDrag.ghost._orient = s.orient;
      }
      if (s.dist <= SNAP_RADIUS) {
        const r = canvas.getBoundingClientRect();
        x = r.left + s.center.x * viewScale; y = r.top + s.center.y * viewScale;
      }
    }
    paletteDrag.ghost.style.left = (x - paletteDrag.ghost._ox) + 'px';
    paletteDrag.ghost.style.top = (y - paletteDrag.ghost._oy) + 'px';
  }
  document.querySelectorAll('.part').forEach(el => {
    el.title = NAMES[el.dataset.tool] || 'Kabel';
    el.addEventListener('pointerdown', e => {
      const tool = el.dataset.tool;
      paletteDrag = {
        tool, sx: e.clientX, sy: e.clientY, moved: false,
        ghost: tool === 'cable' ? null : makeGhost(tool)
      };
      moveGhost(e);
      e.preventDefault();
    });
  });
  document.addEventListener('pointermove', e => {
    if (!paletteDrag) return;
    if (Math.hypot(e.clientX - paletteDrag.sx, e.clientY - paletteDrag.sy) > 4) paletteDrag.moved = true;
    moveGhost(e);
  });
  document.addEventListener('pointerup', e => {
    if (!paletteDrag) return;
    const pd = paletteDrag; paletteDrag = null;
    if (pd.ghost) pd.ghost.remove();
    if (pd.moved) {
      if (overCanvas(e)) {
        const p = pos(e);
        if (SLOT_TYPES.includes(pd.tool)) addComponent(pd.tool, p.x, p.y);
        else if (DEVICE_TYPES.includes(pd.tool)) addDevice(pd.tool, p.x, p.y);
      }
      activeTool = pd.tool;
      updateTools();
    } else {
      activeTool = activeTool === pd.tool ? null : pd.tool;
      connecting = null; cableDragStart = null; updateTools();
      if (activeTool) {
        toast(DEVICE_TYPES.includes(activeTool)
          ? 'Gerät gewählt – auf das Brett klicken, dann mit Kabel anschließen.'
          : SLOT_TYPES.includes(activeTool)
            ? 'Bauteil gewählt – auf das Brett klicken. Die Ausrichtung ergibt sich automatisch.'
            : 'Kabel: Loch oder Buchse anklicken, dann zweites anklicken (oder ziehen).');
      }
    }
  });

  /* ---------- Export / import (readable text file) ---------- */
  function fmtEndText(e) {
    return e.kind === 'hole' ? (e.i + ',' + e.j + '.' + e.d) : (e.devId + '.' + e.termId);
  }
  function exportCircuitText() {
    const lines = [
      '# Stromkreis-Labor Schaltung v1',
      '# Exportiert: ' + new Date().toISOString().slice(0, 16).replace('T', ' '),
      '',
      '[Geraete]'
    ];
    devices.forEach(d => {
      const base = d.id + ': ' + NAMES[d.type]
        + ' | x=' + Math.round(d.x)
        + ' | y=' + Math.round(d.y)
        + ' | drehung=' + (d.rot * 90);
      if (d.type === 'battery') {
        lines.push(base + ' | spannung=' + Number(d.voltage));
      } else {
        lines.push(base + ' | modus=' + d.mode + (d.blown ? ' | sicherung=defekt' : ''));
      }
    });
    lines.push('', '[Bauteile]');
    components.forEach(c => {
      let line = c.id + ': ' + NAMES[c.type]
        + ' | i=' + c.i
        + ' | j=' + c.j
        + ' | ausrichtung=' + c.orient;
      if (laneOf(c)) line += ' | bahn=' + laneOf(c);
      if (c.type === 'resistor') line += ' | widerstand=' + Number(c.resistance);
      else if (c.type === 'bulb') {
        line += ' | widerstand=' + Number(c.resistance)
          + ' | nennspannung=' + Number(c.nominalVoltage || settings.bulbVoltage);
        if (c.blown) line += ' | durchgebrannt=ja';
      } else if (c.type === 'switch') line += ' | geschlossen=' + (c.closed ? 'ja' : 'nein');
      lines.push(line);
    });
    lines.push('', '[Kabel]');
    connections.forEach(w => {
      lines.push(w.id + ': ' + fmtEndText(w.a) + ' -> ' + fmtEndText(w.b));
    });
    return lines.join('\n') + '\n';
  }

  function parseCircuitText(raw) {
    const text = String(raw || '').replace(/^\uFEFF/, '').trim();
    if (!text) throw new Error('Die Datei ist leer.');
    if (text.startsWith('{')) {
      const obj = JSON.parse(text);
      return normalizeImported(obj.devices || [], obj.components || [], obj.connections || []);
    }

    const devMap = { flachbatterie: 'battery', battery: 'battery', multimeter: 'multimeter' };
    const compMap = {
      widerstand: 'resistor', resistor: 'resistor',
      'glühlampe': 'bulb', gluehlampe: 'bulb', bulb: 'bulb',
      schalter: 'switch', 'switch': 'switch',
      'steckbrücke': 'jumper', steckbruecke: 'jumper', jumper: 'jumper'
    };
    const modeMap = { v: 'V', ma: 'mA', '200ma': 'mA', '10a': '10A', ohm: 'ohm', 'ω': 'ohm' };

    const parsedDevs = [], parsedComps = [], parsedWires = [];
    let section = null, autoId = 1, seenSection = false;
    const lines = text.split(/\r?\n/);

    function parseKV(parts, lineNo) {
      const kv = {};
      for (const part of parts) {
        const eq = part.indexOf('=');
        if (eq < 0) throw new Error('Zeile ' + lineNo + ': Ungültiges Feld "' + part + '"');
        const k = part.slice(0, eq).trim().toLowerCase();
        const v = part.slice(eq + 1).trim();
        kv[k] = v;
      }
      return kv;
    }
    const toNum = (v, label, lineNo) => {
      const n = Number(String(v).replace(',', '.'));
      if (!Number.isFinite(n)) throw new Error('Zeile ' + lineNo + ': Ungültige Zahl für "' + label + '"');
      return n;
    };

    lines.forEach((rawLine, idx) => {
      const lineNo = idx + 1;
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith(';') || line.startsWith('//')) return;

      const sec = line.match(/^\[([^\]]+)\]$/);
      if (sec) {
        const s = sec[1].trim().toLowerCase();
        if (s === 'geraete' || s === 'geräte' || s === 'devices') section = 'devices';
        else if (s === 'bauteile' || s === 'components') section = 'components';
        else if (s === 'kabel' || s === 'connections' || s === 'wires') section = 'cables';
        else throw new Error('Zeile ' + lineNo + ': Unbekannter Abschnitt [' + sec[1] + ']');
        seenSection = true;
        return;
      }
      if (!section) throw new Error('Zeile ' + lineNo + ': Inhalt außerhalb eines Abschnitts.');

      if (section === 'cables') {
        const colon = line.indexOf(':');
        const id = colon >= 0 ? line.slice(0, colon).trim() : ('w' + autoId++);
        const expr = (colon >= 0 ? line.slice(colon + 1) : line).trim();
        const parts = expr.split(/\s*(?:->|<->|--)\s*/);
        if (parts.length !== 2 || !parts[0] || !parts[1]) {
          throw new Error('Zeile ' + lineNo + ': Kabelformat "endeA -> endeB" erwartet.');
        }
        parsedWires.push({ id, rawA: parts[0], rawB: parts[1], lineNo });
        return;
      }

      const colon = line.indexOf(':');
      const segs = (colon >= 0 ? line.slice(colon + 1) : line).split('|').map(s => s.trim()).filter(Boolean);
      if (!segs.length) throw new Error('Zeile ' + lineNo + ': Fehlender Typ.');
      const typeName = segs[0].toLowerCase();
      const kv = parseKV(segs.slice(1), lineNo);

      if (section === 'devices') {
        const type = devMap[typeName];
        if (!type) throw new Error('Zeile ' + lineNo + ': Unbekanntes Gerät "' + segs[0] + '"');
        const id = colon >= 0 ? line.slice(0, colon).trim() : ('d' + autoId++);
        const x = kv.x !== undefined ? toNum(kv.x, 'x', lineNo) : 120;
        const y = kv.y !== undefined ? toNum(kv.y, 'y', lineNo) : 120;
        let rot = 0;
        if (kv.drehung !== undefined) rot = ((Math.round(toNum(kv.drehung, 'drehung', lineNo) / 90) % 4) + 4) % 4;
        else if (kv.rot !== undefined) rot = ((Math.round(toNum(kv.rot, 'rot', lineNo)) % 4) + 4) % 4;
        const d = { id, type, x, y, rot };
        if (type === 'battery') {
          d.voltage = clamp(kv.spannung !== undefined ? toNum(kv.spannung, 'spannung', lineNo)
            : (kv.voltage !== undefined ? toNum(kv.voltage, 'voltage', lineNo) : 4.5), 1.5, 12);
        } else {
          const mRaw = String(kv.modus || kv.mode || 'v').replace(/\s+/g, '').toLowerCase();
          d.mode = modeMap[mRaw] || 'V';
          const bRaw = String(kv.sicherung || kv.blown || '').toLowerCase();
          if (bRaw === 'defekt' || bRaw === 'blown' || bRaw === 'true' || bRaw === 'ja') d.blown = true;
        }
        parsedDevs.push(d);
      } else {
        const type = compMap[typeName];
        if (!type) throw new Error('Zeile ' + lineNo + ': Unbekanntes Bauteil "' + segs[0] + '"');
        const id = colon >= 0 ? line.slice(0, colon).trim() : ('c' + autoId++);
        const i = Math.round(toNum(kv.i !== undefined ? kv.i : 0, 'i', lineNo));
        const j = Math.round(toNum(kv.j !== undefined ? kv.j : 0, 'j', lineNo));
        if (i < 0 || j < 0) throw new Error('Zeile ' + lineNo + ': Negative Steckplatz-Koordinaten.');
        const oRaw = String(kv.ausrichtung || kv.orient || 'h').toLowerCase();
        const orient = (oRaw === 'v' || oRaw === 'senkrecht' || oRaw === 'vertikal') ? 'v' : 'h';
        const c = { id, type, orient, i, j };
        if (kv.bahn !== undefined || kv.lane !== undefined) {
          const laneRaw = Math.round(toNum(kv.bahn ?? kv.lane, 'bahn', lineNo));
          if (laneRaw === -1 || laneRaw === 1) c.lane = laneRaw;
        }
        if (type === 'resistor') {
          c.resistance = clamp(toNum(kv.widerstand ?? kv.resistance ?? 22, 'widerstand', lineNo), 1, 1000);
        } else if (type === 'bulb') {
          c.resistance = clamp(toNum(kv.widerstand ?? kv.resistance ?? settings.bulbResistance, 'widerstand', lineNo), 1, 1000);
          c.nominalVoltage = clamp(toNum(kv.nennspannung ?? kv.nominalvoltage ?? settings.bulbVoltage, 'nennspannung', lineNo), 0.5, 24);
          const bl = String(kv.durchgebrannt ?? kv.blown ?? '').toLowerCase();
          if (bl === 'ja' || bl === 'true' || bl === '1') c.blown = true;
        } else if (type === 'switch') {
          const cl = String(kv.geschlossen ?? kv.closed ?? 'ja').toLowerCase();
          c.closed = !(cl === 'nein' || cl === 'offen' || cl === 'false' || cl === '0');
        }
        parsedComps.push(c);
      }
    });

    if (!seenSection) throw new Error('Keine gültigen Schaltungs-Abschnitte gefunden.');
    return normalizeImported(parsedDevs, parsedComps, parsedWires);
  }

  function normalizeImported(rawDevs, rawComps, rawWires) {
    const devIds = new Set();
    const outDevs = rawDevs.map(d => {
      if (!d || !DEVICE_TYPES.includes(d.type) || !d.id) throw new Error('Ungültiges Gerät im Import.');
      if (devIds.has(d.id)) throw new Error('Doppelte Geräte-ID: ' + d.id);
      devIds.add(d.id);
      const hx = d.type === 'multimeter' ? 62 : 50;
      const hy = d.type === 'multimeter' ? 90 : 46;
      const out = {
        id: String(d.id), type: d.type,
        x: clamp(Number(d.x) || hx, hx, Math.max(hx, DW - hx)),
        y: clamp(Number(d.y) || hy, hy, Math.max(hy, DH - hy)),
        rot: ((Number(d.rot) || 0) % 4 + 4) % 4
      };
      if (d.type === 'battery') out.voltage = clamp(Number(d.voltage) || 4.5, 1.5, 12);
      else {
        out.mode = ['V', 'mA', '10A', 'ohm'].includes(d.mode) ? d.mode : 'V';
        if (d.blown) out.blown = true;
      }
      return out;
    });

    const compIds = new Set(), usedSlots = new Set(), occHoles = [];
    const outComps = rawComps.map(c => {
      if (!c || !SLOT_TYPES.includes(c.type) || !c.id) throw new Error('Ungültiges Bauteil im Import.');
      if (compIds.has(c.id)) throw new Error('Doppelte Bauteil-ID: ' + c.id);
      compIds.add(c.id);
      const orient = c.orient === 'v' ? 'v' : 'h';
      const i = Math.max(0, Math.round(Number(c.i) || 0));
      const j = Math.max(0, Math.round(Number(c.j) || 0));
      const lane = c.lane === -1 || c.lane === 1 ? c.lane : 0;
      const sk = orient + ':' + i + ',' + j + (lane ? ':' + lane : '');
      if (usedSlots.has(sk)) throw new Error('Doppelte Steckplatz-Belegung bei ' + sk);
      usedSlots.add(sk);
      const out = { id: String(c.id), type: c.type, orient, i, j };
      if (lane) out.lane = lane;
      if (c.type === 'resistor') out.resistance = clamp(Number(c.resistance) || 22, 1, 1000);
      else if (c.type === 'bulb') {
        out.resistance = clamp(Number(c.resistance) || settings.bulbResistance, 1, 1000);
        out.nominalVoltage = clamp(Number(c.nominalVoltage) || settings.bulbVoltage, 0.5, 24);
        if (c.blown) out.blown = true;
      } else if (c.type === 'switch') out.closed = c.closed !== false;
      const holes = componentHoles(out);
      for (const h of holes) {
        if (occHoles.some(o => sameHole(o, h))) {
          throw new Error('Bauteil ' + out.id + ' kollidiert am Loch '
            + h.i + ',' + h.j + '.' + h.d + ' mit einem anderen Bauteil.');
        }
      }
      holes.forEach(h => occHoles.push(h));
      return out;
    });

    const devById = new Map(outDevs.map(d => [d.id, d]));
    function resolveEnd(raw, epObj, lineNo) {
      if (epObj && (epObj.kind === 'hole' || epObj.kind === 'term')) {
        if (epObj.kind === 'hole') {
          const h = { kind: 'hole', i: Number(epObj.i), j: Number(epObj.j), d: String(epObj.d).toUpperCase() };
          if (!ALL_HOLE_CODES.includes(h.d) || h.i < 0 || h.j < 0) throw new Error('Ungültiges Brettloch.');
          if (occHoles.some(o => sameHole(o, h))) throw new Error('Kabel steckt in belegtem Bauteilloch.');
          return h;
        }
        const dev = devById.get(epObj.devId);
        if (!dev || !TERMS[dev.type][epObj.termId]) throw new Error('Unbekannte Gerätebuchse: ' + epObj.devId + '.' + epObj.termId);
        return { kind: 'term', devId: dev.id, termId: epObj.termId };
      }
      const s = String(raw || '').trim();
      const hm = s.match(/^(\d+)\s*,\s*(\d+)\s*\.\s*(TL|TR|BL|BR|C|L|R|T|B)$/i);
      if (hm) {
        const h = { kind: 'hole', i: parseInt(hm[1], 10), j: parseInt(hm[2], 10), d: hm[3].toUpperCase() };
        if (!ALL_HOLE_CODES.includes(h.d)) throw new Error('Ungültiges Brettloch.');
        if (occHoles.some(o => sameHole(o, h))) {
          throw new Error('Zeile ' + lineNo + ': Loch ' + s + ' ist durch ein Bauteil belegt.');
        }
        return h;
      }
      const tm = s.match(/^([A-Za-z0-9_-]+)\s*\.\s*([A-Za-z0-9_-]+)$/);
      if (tm) {
        const dev = devById.get(tm[1]);
        if (!dev) throw new Error('Zeile ' + lineNo + ': Unbekanntes Gerät "' + tm[1] + '"');
        const termKey = Object.keys(TERMS[dev.type]).find(k => k.toLowerCase() === tm[2].toLowerCase());
        if (!termKey) throw new Error('Zeile ' + lineNo + ': Unbekannte Buchse "' + s + '"');
        return { kind: 'term', devId: dev.id, termId: termKey };
      }
      throw new Error('Zeile ' + lineNo + ': Ungültiger Kabel-Endpunkt "' + s + '"');
    }

    const outWires = [];
    rawWires.forEach((w, idx) => {
      const a = resolveEnd(w.rawA, w.a, w.lineNo || (idx + 1));
      const b = resolveEnd(w.rawB, w.b, w.lineNo || (idx + 1));
      if (sameEndpoint(a, b)) return;
      const dup = outWires.some(x => (sameEndpoint(x.a, a) && sameEndpoint(x.b, b))
        || (sameEndpoint(x.a, b) && sameEndpoint(x.b, a)));
      if (!dup) outWires.push({ id: String(w.id || ('w' + (idx + 1))), a, b });
    });

    let maxNum = 0;
    [...outDevs, ...outComps, ...outWires].forEach(x => {
      const m = String(x.id).match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    });
    return { devices: outDevs, components: outComps, connections: outWires, nextId: maxNum + 1 };
  }

  /* ---------- Schematic ---------- */
  let schematicResult = null;
  let schematicBoth = null;
  let schematicMode = 'board';
  let schematicAnim = null;
  const schematicOverlay = document.getElementById('schematic-overlay');
  function schematicData() {
    const active = components.filter(c => !isGhostComponent(c));
    return {
      components: active.map(c => ({
        id: c.id, type: c.type, orient: c.orient, i: c.i, j: c.j, lane: laneOf(c),
        resistance: c.resistance, closed: c.closed, nominalVoltage: c.nominalVoltage,
        blown: !!c.blown
      })),
      devices: devices.map(d => ({
        id: d.id, type: d.type, voltage: d.voltage, mode: d.mode, blown: !!d.blown
      })),
      connections: connections.map(w => ({ id: w.id, a: { ...w.a }, b: { ...w.b } })),
      settings: { bulbVoltage: settings.bulbVoltage },
      boardSide
    };
  }
  function downloadBlobFile(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  /* Animation between the two arrangements: elements with an identical
   * data-key are interpolated, new/removed elements are faded in/out. */
  function cancelSchematicAnimation() {
    if (schematicAnim) {
      schematicAnim.cancelled = true;
      clearTimeout(schematicAnim.timer);
      schematicAnim = null;
    }
  }
  function parseSvgTransform(el) {
    const s = el.getAttribute('transform') || '';
    let m = s.match(/translate\(([-\d.]+)[ ,]+([-\d.]+)\)\s*rotate\(([-\d.]+)\)/);
    if (m) return { x: +m[1], y: +m[2], a: +m[3] };
    m = s.match(/translate\(([-\d.]+)[ ,]+([-\d.]+)\)/);
    return m ? { x: +m[1], y: +m[2], a: 0 } : null;
  }
  function svgPathPoints(d) {
    const cmds = String(d || '').match(/[MLA][^MLA]*/g) || [];
    const pts = [];
    cmds.forEach(cmd => {
      const n = (cmd.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
      if (cmd[0] === 'M' || cmd[0] === 'L') pts.push({ x: n[0], y: n[1] });
      else if (cmd[0] === 'A') pts.push({ x: n[n.length - 2], y: n[n.length - 1] });
    });
    return pts;
  }
  function resampleSvgPath(d, count) {
    const pts = svgPathPoints(d);
    if (!pts.length) return Array.from({ length: count }, () => ({ x: 0, y: 0 }));
    if (pts.length === 1) return Array.from({ length: count }, () => ({ ...pts[0] }));
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    }
    const total = cum[cum.length - 1];
    if (total < 1e-6) return Array.from({ length: count }, () => ({ ...pts[0] }));
    const out = [];
    let seg = 1;
    for (let k = 0; k < count; k++) {
      const at = total * k / (count - 1);
      while (seg < cum.length - 1 && cum[seg] < at) seg++;
      const t0 = cum[seg - 1], t1 = cum[seg];
      const f = t1 > t0 ? (at - t0) / (t1 - t0) : 0;
      out.push({
        x: pts[seg - 1].x + (pts[seg].x - pts[seg - 1].x) * f,
        y: pts[seg - 1].y + (pts[seg].y - pts[seg - 1].y) * f
      });
    }
    return out;
  }
  function morphSvg(container, fromSvg, toSvg, duration) {
    cancelSchematicAnimation();
    const token = { cancelled: false, timer: null };
    schematicAnim = token;
    const fromDoc = new DOMParser().parseFromString(fromSvg, 'image/svg+xml');
    const toDoc = new DOMParser().parseFromString(toSvg, 'image/svg+xml');
    const fromRoot = document.importNode(fromDoc.documentElement, true);
    container.replaceChildren(fromRoot);
    const fromMap = new Map(), toMap = new Map();
    fromRoot.querySelectorAll('[data-key]').forEach(el => fromMap.set(el.getAttribute('data-key'), el));
    toDoc.documentElement.querySelectorAll('[data-key]').forEach(el => toMap.set(el.getAttribute('data-key'), el));
    const tunnels = fromRoot.querySelector('#tunnels');
    if (tunnels) tunnels.style.opacity = '0';
    const items = [], fadeOut = [], fadeIn = [];
    fromMap.forEach((el, key) => {
      const target = toMap.get(key);
      if (!target) { fadeOut.push(el); return; }
      const a = parseSvgTransform(el), b = parseSvgTransform(target);
      if (a && b) items.push({ type: 'transform', el, from: a, to: b });
      else if (el.tagName.toLowerCase() === 'path') {
        items.push({ type: 'path', el,
          from: resampleSvgPath(el.getAttribute('d'), 32),
          to: resampleSvgPath(target.getAttribute('d'), 32) });
      } else if (el.hasAttribute('x') && target.hasAttribute('x')) {
        items.push({ type: 'xy', el,
          from: { x: +el.getAttribute('x'), y: +el.getAttribute('y') },
          to: { x: +target.getAttribute('x'), y: +target.getAttribute('y') } });
      }
    });
    toMap.forEach((el, key) => {
      if (fromMap.has(key)) return;
      const parentId = el.parentElement && el.parentElement.id;
      const parent = parentId ? fromRoot.querySelector('#' + parentId) : null;
      const clone = document.importNode(el, true);
      clone.style.opacity = '0';
      (parent || fromRoot).appendChild(clone);
      fadeIn.push(clone);
    });
    // Pair conductors without a matching key to transition into each other,
    // so their movement can be seen; only the rest is faded in/out.
    const keyOf = el => el.getAttribute('data-key') || '';
    const outWires = fadeOut.filter(el => keyOf(el).startsWith('w:'));
    const inWires = fadeIn.filter(el => keyOf(el).startsWith('w:'));
    const pairs = Math.min(outWires.length, inWires.length);
    for (let i = 0; i < pairs; i++) {
      const a = outWires[i], b = inWires[i];
      items.push({ type: 'path', el: a,
        from: resampleSvgPath(a.getAttribute('d'), 32),
        to: resampleSvgPath(b.getAttribute('d'), 32) });
      fadeOut.splice(fadeOut.indexOf(a), 1);
      fadeIn.splice(fadeIn.indexOf(b), 1);
      if (b.parentNode) b.parentNode.removeChild(b);
    }
    function finish() {
      if (token.cancelled || token.done) return;
      token.done = true;
      clearTimeout(token.timer);
      container.innerHTML = toSvg;
      if (schematicAnim === token) schematicAnim = null;
    }
    token.timer = setTimeout(finish, duration + 150);
    const start = performance.now();
    function frame(now) {
      if (token.cancelled || token.done) return;
      const t = Math.min(1, (now - start) / duration);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      items.forEach(it => {
        const v = k => it.from[k] + (it.to[k] - it.from[k]) * e;
        if (it.type === 'transform') {
          it.el.setAttribute('transform', 'translate(' + v('x').toFixed(1) + ' ' + v('y').toFixed(1)
            + ') rotate(' + v('a').toFixed(1) + ')');
        } else if (it.type === 'path') {
          let d = '';
          for (let i = 0; i < it.from.length; i++) {
            d += (i ? ' L ' : 'M ') + (it.from[i].x + (it.to[i].x - it.from[i].x) * e).toFixed(1)
              + ' ' + (it.from[i].y + (it.to[i].y - it.from[i].y) * e).toFixed(1);
          }
          it.el.setAttribute('d', d);
        } else {
          it.el.setAttribute('x', v('x').toFixed(1));
          it.el.setAttribute('y', v('y').toFixed(1));
        }
      });
      fadeOut.forEach(el => { el.style.opacity = String(1 - e); });
      fadeIn.forEach(el => { el.style.opacity = String(e); });
      if (t < 1) requestAnimationFrame(frame);
      else finish();
    }
    requestAnimationFrame(frame);
  }

  function updateSchematicModeButton() {
    const btn = document.getElementById('btn-schematic-mode');
    if (!btn) return;
    const tidy = schematicMode === 'tidy';
    btn.textContent = tidy ? 'Wie auf dem Brett anzeigen' : 'Übersichtlich anzeigen';
    btn.title = tidy ? 'Anordnung wie auf dem Steckbrett zeigen' : 'Bauteile übersichtlich anordnen';
    btn.disabled = !schematicBoth || !schematicBoth.ok;
  }
  function openSchematic() {
    const overlay = document.getElementById('schematic-overlay');
    const preview = document.getElementById('schematic-preview');
    const btnSvg = document.getElementById('btn-schematic-svg');
    const btnPng = document.getElementById('btn-schematic-png');
    cancelSchematicAnimation();
    schematicBoth = window.SchematicBuilder
      ? window.SchematicBuilder.buildBoth(schematicData())
      : { ok: false, error: 'Das Modul für die Schaltskizze konnte nicht geladen werden.' };
    schematicMode = 'board';
    schematicResult = schematicBoth.ok ? schematicBoth.board : schematicBoth;
    if (!schematicBoth.ok) {
      preview.innerHTML = '';
      const p = document.createElement('div');
      p.className = 'schematic-empty';
      p.textContent = schematicBoth.error || 'Die Schaltskizze konnte nicht erstellt werden.';
      preview.appendChild(p);
      btnSvg.disabled = true; btnPng.disabled = true;
    } else {
      preview.innerHTML = schematicResult.svg;
      btnSvg.disabled = false; btnPng.disabled = false;
    }
    updateSchematicModeButton();
    overlay.classList.remove('hidden');
  }
  function toggleSchematicMode() {
    if (!schematicBoth || !schematicBoth.ok) return;
    const next = schematicMode === 'board' ? 'tidy' : 'board';
    const target = schematicBoth[next];
    const preview = document.getElementById('schematic-preview');
    morphSvg(preview, schematicResult.svg, target.svg, 400);
    schematicMode = next;
    schematicResult = target;
    updateSchematicModeButton();
  }
  function closeSchematic() {
    cancelSchematicAnimation();
    document.getElementById('schematic-overlay').classList.add('hidden');
  }
  function saveSchematicSvg() {
    if (!schematicResult || !schematicResult.ok) return;
    downloadBlobFile(new Blob([schematicResult.svg], { type: 'image/svg+xml;charset=utf-8' }), 'schaltskizze.svg');
    toast('Schaltskizze als schaltskizze.svg gespeichert.');
  }
  function saveSchematicPng() {
    if (!schematicResult || !schematicResult.ok) return;
    const res = schematicResult;
    const svgBlob = new Blob([res.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = 2;
        const cv = document.createElement('canvas');
        cv.width = Math.round(res.width * scale);
        cv.height = Math.round(res.height * scale);
        const c = cv.getContext('2d');
        c.fillStyle = '#ffffff'; c.fillRect(0, 0, cv.width, cv.height);
        c.drawImage(img, 0, 0, cv.width, cv.height);
        cv.toBlob(blob => {
          URL.revokeObjectURL(url);
          if (!blob) { toast('PNG konnte nicht erstellt werden.'); return; }
          downloadBlobFile(blob, 'schaltskizze.png');
          toast('Schaltskizze als schaltskizze.png gespeichert.');
        }, 'image/png');
      } catch (err) {
        URL.revokeObjectURL(url);
        toast('PNG konnte nicht erstellt werden.');
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('PNG konnte nicht erstellt werden.'); };
    img.src = url;
  }
  document.getElementById('btn-schematic').addEventListener('click', openSchematic);
  document.getElementById('btn-schematic-mode').addEventListener('click', toggleSchematicMode);
  document.getElementById('btn-close-schematic-x').addEventListener('click', closeSchematic);
  document.getElementById('btn-schematic-close').addEventListener('click', closeSchematic);
  document.getElementById('btn-schematic-svg').addEventListener('click', saveSchematicSvg);
  document.getElementById('btn-schematic-png').addEventListener('click', saveSchematicPng);
  schematicOverlay.addEventListener('click', e => { if (e.target.id === 'schematic-overlay') closeSchematic(); });

  /* ---------- Buttons / keys ---------- */
  function updateSideButton() {
    const btn = document.getElementById('btn-side');
    if (!btn) return;
    const back = boardSide === 'back';
    const label = back ? 'Zur Vorderseite wechseln' : 'Zur Rückseite wechseln';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.classList.toggle('side-back', back);
    btn.setAttribute('aria-pressed', String(back));
  }
  function setBoardSide(side) {
    side = side === 'back' ? 'back' : 'front';
    if (side === boardSide) return;
    const moves = side === 'front' ? planFrontPromotions() : [];
    if (moves.length) pushHistory();
    boardSide = side;
    moves.forEach(c => { delete c.lane; });
    connecting = null; cableDragStart = null; cableReplug = null;
    drag = null; hoverEndpoint = null; cancelLongPress();
    updateSideButton(); updateTools();
    recompute();
  }
  const appEl = document.querySelector('.app');
  if (window.innerWidth < 700) appEl.classList.add('hide-right');
  document.getElementById('btn-left').addEventListener('click', () => {
    appEl.classList.toggle('hide-left'); resize(); updateTools();
  });
  document.getElementById('btn-right').addEventListener('click', () => {
    appEl.classList.toggle('hide-right'); resize(); updateTools();
  });
  document.getElementById('btn-side').addEventListener('click', () => {
    setBoardSide(boardSide === 'front' ? 'back' : 'front');
  });
  document.getElementById('btn-example').addEventListener('click', () => {
    pushHistory();
    loadExample();
    updateHistoryButtons();
    toast('Beispiel geladen.');
  });
  document.getElementById('btn-clear').addEventListener('click', () => {
    pushHistory();
    components = []; connections = []; devices = [];
    selected = null; connecting = null; cableDragStart = null; cableReplug = null; activeTool = null;
    updateTools(); recompute(); toast('Neues, leeres Brett.');
  });
  document.getElementById('btn-undo').addEventListener('click', undo);
  document.getElementById('btn-redo').addEventListener('click', redo);
  document.getElementById('btn-export').addEventListener('click', () => {
    const blob = new Blob([exportCircuitText()], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'schaltung.txt';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Schaltung als schaltung.txt exportiert.');
  });
  const fileImport = document.getElementById('file-import');
  document.getElementById('btn-import').addEventListener('click', () => {
    fileImport.value = '';
    fileImport.click();
  });
  fileImport.addEventListener('change', () => {
    const file = fileImport.files && fileImport.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = parseCircuitText(reader.result);
        pushHistory();
        devices = data.devices; components = data.components; connections = data.connections;
        nextId = Math.max(nextId, data.nextId);
        selected = null; connecting = null; cableDragStart = null; cableReplug = null; activeTool = null;
        promoteFrontComponents();
        updateTools(); recompute();
        toast('Schaltung importiert.');
      } catch (err) {
        toast('Import fehlgeschlagen: ' + (err && err.message ? err.message : 'Ungültige Datei'));
      }
    };
    reader.readAsText(file, 'utf-8');
  });

  const settingsOverlay = document.getElementById('settings-overlay');
  function fillSettingsForm(s) {
    document.getElementById('cfg-bulb-voltage').value = s.bulbVoltage;
    document.getElementById('cfg-bulb-resistance').value = s.bulbResistance;
    document.getElementById('cfg-resistor-resistance').value = s.resistorResistance;
    document.getElementById('cfg-battery-ri').value = s.batteryRi;
    document.getElementById('cfg-flow-dir').value = s.flowDir;
    document.getElementById('cfg-show-currents').checked = s.showCurrents;
    document.getElementById('cfg-show-labels').checked = s.showLabels;
  }
  document.getElementById('btn-settings').addEventListener('click', () => {
    fillSettingsForm(settings);
    settingsOverlay.classList.remove('hidden');
  });
  document.getElementById('btn-settings-cancel').addEventListener('click', () => settingsOverlay.classList.add('hidden'));
  settingsOverlay.addEventListener('click', e => { if (e.target.id === 'settings-overlay') settingsOverlay.classList.add('hidden'); });
  document.getElementById('btn-settings-reset').addEventListener('click', () => fillSettingsForm(DEFAULT_SETTINGS));
  document.getElementById('settings-form').addEventListener('submit', e => {
    e.preventDefault();
    const prevBulbV = settings.bulbVoltage;
    const prevResistorR = settings.resistorResistance;
    settings = sanitizeSettings({
      bulbVoltage: document.getElementById('cfg-bulb-voltage').value,
      bulbResistance: document.getElementById('cfg-bulb-resistance').value,
      resistorResistance: document.getElementById('cfg-resistor-resistance').value,
      batteryRi: document.getElementById('cfg-battery-ri').value,
      flowDir: document.getElementById('cfg-flow-dir').value,
      showCurrents: document.getElementById('cfg-show-currents').checked,
      showLabels: document.getElementById('cfg-show-labels').checked
    });
    saveSettings();
    if (settings.resistorResistance !== prevResistorR) {
      activeResistorValue = settings.resistorResistance;
    }
    applySettingsUI();
    if (settings.bulbVoltage !== prevBulbV) {
      components.forEach(c => {
        if (c.type === 'bulb' && (c.nominalVoltage === prevBulbV || c.nominalVoltage == null)) {
          c.nominalVoltage = settings.bulbVoltage;
        }
      });
    }
    settingsOverlay.classList.add('hidden');
    recompute();
    toast('Einstellungen gespeichert.');
  });

  /* ---------- Quick start hint (collapsible, shown once) ---------- */
  const onboardingEl = document.getElementById('onboarding');
  const onboardingToggle = document.getElementById('onboarding-toggle');
  const onboardingClose = document.getElementById('onboarding-close');
  function saveOnboardingState(state) {
    try {
      if (state) localStorage.setItem(ONBOARDING_KEY, state);
      else localStorage.removeItem(ONBOARDING_KEY);
    } catch (_) {}
  }
  function initOnboarding() {
    let state = '';
    try { state = localStorage.getItem(ONBOARDING_KEY) || ''; } catch (_) {}
    if (state === 'hidden') { onboardingEl.classList.add('hidden'); return; }
    onboardingEl.classList.remove('hidden');
    const collapsed = state === 'collapsed';
    onboardingEl.classList.toggle('collapsed', collapsed);
    onboardingToggle.setAttribute('aria-expanded', String(!collapsed));
  }
  onboardingToggle.addEventListener('click', () => {
    const collapsed = onboardingEl.classList.toggle('collapsed');
    onboardingToggle.setAttribute('aria-expanded', String(!collapsed));
    saveOnboardingState(collapsed ? 'collapsed' : '');
  });
  onboardingClose.addEventListener('click', () => {
    onboardingEl.classList.add('hidden');
    saveOnboardingState('hidden');
  });

  document.getElementById('btn-delete').addEventListener('click', deleteSelected);
  document.getElementById('btn-help').addEventListener('click', () => document.getElementById('help-overlay').classList.remove('hidden'));
  document.getElementById('btn-close-help').addEventListener('click', () => document.getElementById('help-overlay').classList.add('hidden'));
  document.getElementById('help-overlay').addEventListener('click', e => { if (e.target.id === 'help-overlay') e.currentTarget.classList.add('hidden'); });
  window.addEventListener('keydown', e => {
    const activeEl = document.activeElement;
    const tag = activeEl && activeEl.tagName;
    const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
      || (activeEl && activeEl.isContentEditable);
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !inInput) {
      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
        return;
      }
      if (key === 'y') { e.preventDefault(); redo(); return; }
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !inInput) { e.preventDefault(); deleteSelected(); }
    if (e.key === 'Escape') {
      settingsOverlay.classList.add('hidden');
      cancelSchematicAnimation();
      schematicOverlay.classList.add('hidden');
      document.getElementById('help-overlay').classList.add('hidden');
      selected = null; connecting = null; cableDragStart = null; cableReplug = null; activeTool = null;
      hoverEndpoint = null; updateTools(); updatePanel();
    }
  });

  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    W = r.width; H = r.height;
    // Always show at least 6x4 crosses (landscape) or 4x6 (portrait).
    const portrait = r.height > r.width;
    const baseW = portrait ? 640 : 960;
    const baseH = portrait ? 960 : 640;
    viewScale = clamp(Math.min(r.width / baseW, r.height / baseH), 0.12, 1.35);
    DW = r.width / viewScale; DH = r.height / viewScale;
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    ctx.setTransform(dpr * viewScale, 0, 0, dpr * viewScale, 0, 0);
  }
  window.addEventListener('resize', resize);
  if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas.parentElement);

  loadSettings();
  applySettingsUI();
  updateSideButton();
  resize();
  loadExample();
  initOnboarding();
  updateHistoryButtons();
  requestAnimationFrame(render);
})();
