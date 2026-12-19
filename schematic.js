/*
 * schematic.js – generates a schematic (SVG) from the breadboard circuit.
 *
 * Principle:
 *  - Plug-in components keep their arrangement on the cross grid (i,j).
 *  - Jumpers are treated as continuous connections (conductor tracks).
 *  - Batteries and multimeters are placed on free grid positions around the
 *    board so that all conductors run axis-aligned (90°).
 *  - Cables are routed on a grid with right-angled paths (A*).
 *  - Resistors are drawn as rectangles (IEC).
 */
(function () {
  'use strict';

  const S = 40;          // Grid spacing in SVG pixels (build view)
  const TIDY_S = 30;     // narrower grid in the overview -> smaller spacing
  const TIDY_SYM = 1.25; // larger symbols in the overview
  const U = 4 * S;       // distance between two cross groups (corresponds to P=160 on the board)
  const M = 5;           // margin in grid steps (space for devices and conductors)
  const PAD_X = 40;
  const PAD_TOP = 66;
  const PAD_BOT = 36;
  const BEND_COST = 1.1;
  const CROSS_COST = 7;
  const SOFT_CROSS_COST = 6;
  const SOFT_TURN_COST = 16;
  // Semicircular arc at crossings: diameter = half of the narrow
  // width of the resistor body (24 px) = 12 px, so radius 6 px.
  const BRIDGE_R = 6;

  // Directions: 0 = E, 1 = S, 2 = W, 3 = N
  const DX = [1, 0, -1, 0];
  const DY = [0, 1, 0, -1];

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function fmtOhm(R) {
    R = Number(R) || 0;
    return R >= 1000 ? (R / 1000).toFixed(1).replace('.', ',') + ' kΩ' : Math.round(R) + ' Ω';
  }
  function fmtV(V) {
    return String(Number(V)).replace('.', ',') + ' V';
  }
  function vertexKey(x, y) { return x + ',' + y; }
  function edgeKey(a, b) {
    return a.x < b.x || (a.x === b.x && a.y < b.y)
      ? a.x + ',' + a.y + '|' + b.x + ',' + b.y
      : b.x + ',' + b.y + '|' + a.x + ',' + a.y;
  }
  function sameGrid(a, b) { return a.x === b.x && a.y === b.y; }

  // Designators (L1, R1, B1, V1, A1, ...) assigned in each category from top left
  // to bottom right – independent of the creation order.
  function assignDesignators(compDraws, layouts) {
    const entries = [];
    compDraws.forEach(cd => {
      const t = cd.c.type;
      if (t === 'jumper') return;
      const prefix = t === 'resistor' ? 'R' : t === 'bulb' ? 'L' : 'S';
      entries.push({ prefix, x: cd.center.x, y: cd.center.y, target: cd });
    });
    layouts.forEach(l => {
      const d = l.d;
      let prefix = null;
      if (d.type === 'battery') prefix = 'B';
      else if (d.type === 'multimeter') {
        prefix = d.mode === 'ohm' ? 'Ω' : d.mode === 'V' ? 'V' : 'A';
      }
      if (!prefix) return;
      entries.push({ prefix, x: l.cx, y: l.cy, target: l });
    });
    const counters = Object.create(null);
    entries.sort((a, b) => a.y - b.y || a.x - b.x || a.prefix.localeCompare(b.prefix));
    entries.forEach(e => {
      counters[e.prefix] = (counters[e.prefix] || 0) + 1;
      e.target.designator = e.prefix + counters[e.prefix];
    });
  }

  function termPair(d) {
    if (d.type === 'battery') return ['plus', 'minus'];
    if (d.type === 'multimeter') return d.mode === '10A' ? ['com', 'a10'] : ['com', 'v'];
    return [];
  }
  const PIN_VARIANTS = [
    { a: [-1, 0], b: [1, 0], angle: 0 },
    { a: [0, -1], b: [0, 1], angle: 90 },
    { a: [1, 0], b: [-1, 0], angle: 180 },
    { a: [0, 1], b: [0, -1], angle: 270 }
  ];

  // Small binary heap for A*
  function MinHeap() { this.a = []; }
  MinHeap.prototype.push = function (item) {
    const a = this.a; a.push(item);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].f <= a[i].f) break;
      const t = a[p]; a[p] = a[i]; a[i] = t; i = p;
    }
  };
  MinHeap.prototype.pop = function () {
    const a = this.a;
    if (!a.length) return null;
    const top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l].f < a[m].f) m = l;
        if (r < a.length && a[r].f < a[m].f) m = r;
        if (m === i) break;
        const t = a[m]; a[m] = a[i]; a[i] = t; i = m;
      }
    }
    return top;
  };

  // Builds the arrangement faithful to the physical build (previous representation).
  function buildBoardCtx(data) {
    data = data || {};
    const rawComps = Array.isArray(data.components) ? data.components : [];
    const rawDevs = Array.isArray(data.devices) ? data.devices : [];
    const rawWires = Array.isArray(data.connections) ? data.connections : [];

    const devById = new Map(rawDevs.map(d => [d.id, d]));
    const comps = rawComps.map(c => ({
      id: c.id, type: c.type, orient: c.orient === 'v' ? 'v' : 'h',
      i: Number(c.i) || 0, j: Number(c.j) || 0,
      lane: c.lane === -1 || c.lane === 1 ? c.lane : 0,
      resistance: c.resistance, closed: c.closed !== false,
      blown: Boolean(c.blown), nominalVoltage: c.nominalVoltage
    }));

    /* ---------- Resolve nodes and cable endpoints ---------- */
    const nodeMap = new Map();   // "i,j" -> {i,j}
    function addNode(i, j) {
      const k = i + ',' + j;
      if (!nodeMap.has(k)) nodeMap.set(k, { i, j });
      return k;
    }
    const compInfo = new Map();
    comps.forEach(c => {
      const ax = c.i, ay = c.j;
      const bx = c.i + (c.orient === 'h' ? 1 : 0);
      const by = c.j + (c.orient === 'v' ? 1 : 0);
      const ka = addNode(ax, ay), kb = addNode(bx, by);
      compInfo.set(c.id, { c, aKey: ka, bKey: kb, aIJ: { i: ax, j: ay }, bIJ: { i: bx, j: by } });
    });

    const cables = [];
    let ignoredCables = 0;
    function resolveEnd(ep) {
      if (!ep) return null;
      if (ep.kind === 'hole') {
        const k = addNode(ep.i, ep.j);
        return { kind: 'hole', key: 'n:' + k, nodeKey: k };
      }
      if (ep.kind === 'term') {
        const d = devById.get(ep.devId);
        if (!d) return null;
        const pair = termPair(d);
        if (!pair.includes(ep.termId)) return { kind: 'inactive', devId: ep.devId, termId: ep.termId };
        return { kind: 'term', key: 't:' + ep.devId + ':' + ep.termId, devId: ep.devId, termId: ep.termId };
      }
      return null;
    }
    rawWires.forEach((w, idx) => {
      const a = resolveEnd(w.a), b = resolveEnd(w.b);
      if (!a || !b || a.kind === 'inactive' || b.kind === 'inactive') { ignoredCables++; return; }
      if (a.key === b.key) return; // electrically the same node potential, no visible conductor needed
      cables.push({ id: w.id || ('w' + (idx + 1)), a, b, orig: idx });
    });

    if (!comps.length && !rawDevs.length && !cables.length) {
      return null;
    }

    /* ---------- Grid size ---------- */
    let minI = Infinity, maxI = -Infinity, minJ = Infinity, maxJ = -Infinity;
    nodeMap.forEach(n => {
      minI = Math.min(minI, n.i); maxI = Math.max(maxI, n.i);
      minJ = Math.min(minJ, n.j); maxJ = Math.max(maxJ, n.j);
    });
    if (!nodeMap.size) { minI = maxI = minJ = maxJ = 0; }
    const Wb = U * (maxI - minI) / S;   // width of the board grid in grid steps
    const Hb = U * (maxJ - minJ) / S;
    const GW = Wb + 2 * M + 1;          // number of grid points in x
    const GH = Hb + 2 * M + 1;
    function nodeTrack(nodeKey) {
      const n = nodeMap.get(nodeKey);
      return { x: M + (U / S) * (n.i - minI), y: M + (U / S) * (n.j - minJ) };
    }
    const zero = { x: 0, y: 0 };

    /* ---------- Device placement ---------- */
    // Collect connections for each active device terminal
    const incident = new Map(); // "t:dev:term" -> [{cable, other}]
    function addIncident(epKey, entry) {
      if (!incident.has(epKey)) incident.set(epKey, []);
      incident.get(epKey).push(entry);
    }
    cables.forEach(cb => {
      if (cb.a.kind === 'term') addIncident(cb.a.key, { cable: cb, other: cb.b });
      if (cb.b.kind === 'term') addIncident(cb.b.key, { cable: cb, other: cb.a });
    });
    const boardCenter = { x: M + Wb / 2, y: M + Hb / 2 };
    function endpointHint(ep) {
      if (ep.kind === 'hole') return nodeTrack(ep.nodeKey);
      if (ep.kind === 'term') {
        const placed = placedByDev.get(ep.devId);
        if (placed && placed.pinByTerm[ep.termId]) return placed.pinByTerm[ep.termId];
        return deviceHint(ep.devId);
      }
      return boardCenter;
    }
    const hintCache = new Map();
    function deviceHint(devId) {
      if (hintCache.has(devId)) return hintCache.get(devId);
      const d = devById.get(devId);
      let sx = 0, sy = 0, n = 0;
      if (d) {
        termPair(d).forEach(t => {
          const list = incident.get('t:' + devId + ':' + t) || [];
          list.forEach(it => {
            if (it.other.kind === 'hole') {
              const p = nodeTrack(it.other.nodeKey); sx += p.x; sy += p.y; n++;
            }
          });
        });
      }
      const res = n ? { x: sx / n, y: sy / n } : { x: boardCenter.x, y: boardCenter.y };
      hintCache.set(devId, res);
      return res;
    }

    const placedByDev = new Map();
    const layouts = [];
    const expandedBoard = {
      x0: M - 2, x1: M + Wb + 2,
      y0: M - 2, y1: M + Hb + 2
    };
    const devOrder = rawDevs.map((d, idx) => ({ d, idx })).sort((p, q) => {
      const cp = termPair(p.d).reduce((s, t) => s + (incident.get('t:' + p.d.id + ':' + t) || []).length, 0);
      const cq = termPair(q.d).reduce((s, t) => s + (incident.get('t:' + q.d.id + ':' + t) || []).length, 0);
      return cq - cp || p.idx - q.idx;
    });

    devOrder.forEach(({ d }) => {
      const pair = termPair(d);
      if (!pair.length) return;
      let best = null;
      for (let cy = 2; cy <= GH - 3; cy++) {
        for (let cx = 2; cx <= GW - 3; cx++) {
          const insideExpanded = cx > expandedBoard.x0 && cx < expandedBoard.x1
            && cy > expandedBoard.y0 && cy < expandedBoard.y1;
          if (insideExpanded) continue;
          let conflict = false;
          for (const p of layouts) {
            if (Math.abs(p.cx - cx) <= 2 && Math.abs(p.cy - cy) <= 2) { conflict = true; break; }
          }
          if (conflict) continue;
          for (let v = 0; v < 4; v++) {
            const pv = PIN_VARIANTS[v];
            const pax = { x: cx + pv.a[0], y: cy + pv.a[1] };
            const pbx = { x: cx + pv.b[0], y: cy + pv.b[1] };
            const pinPos = { [pair[0]]: pax, [pair[1]]: pbx };
            let score = 0.02 * (Math.abs(cx - boardCenter.x) + Math.abs(cy - boardCenter.y));
            if (pv.angle % 180 !== 0) score += 0.04;
            pair.forEach(t => {
              const list = incident.get('t:' + d.id + ':' + t) || [];
              const pp = pinPos[t];
              list.forEach(it => {
                const q = endpointHint(it.other);
                const dist = Math.abs(pp.x - q.x) + Math.abs(pp.y - q.y);
                score += dist;
                if (Math.abs(pp.x - q.x) < 1e-6 || Math.abs(pp.y - q.y) < 1e-6) score -= 1.4;
              });
            });
            if (!best || score < best.score - 1e-9) {
              best = { cx, cy, variant: v, angle: pv.angle, score, pinPos };
            }
          }
        }
      }
      if (!best) return;
      const layout = {
        id: d.id, d, cx: best.cx, cy: best.cy, variant: best.variant,
        angle: best.angle, pins: best.pinPos, pinByTerm: best.pinPos,
        pair
      };
      layouts.push(layout);
      placedByDev.set(d.id, layout);
    });

    /* ---------- Obstacles and fixed conductors (jumpers) ---------- */
    const blocked = new Set();       // hard obstacles (symbol bodies, corners)
    const softOcc = new Map();       // "x,y" -> 'H'|'V' (component lead wire)
    const reserved = new Set();      // pins/nodes: only allowed as start/target
    const wireEdges = new Set();     // already occupied grid edges
    const wireVerts = new Map();     // internal conductor points -> 'H'|'V'|'corner'|'cross'
    const jumperPaths = [];

    nodeMap.forEach((n, k) => {
      const p = nodeTrack(k);
      reserved.add(vertexKey(p.x, p.y));
    });
    layouts.forEach(l => {
      blocked.add(vertexKey(l.cx, l.cy));
      Object.keys(l.pinByTerm).forEach(t => {
        const p = l.pinByTerm[t];
        reserved.add(vertexKey(p.x, p.y));
      });
    });

    function addWireEdge(a, b) { wireEdges.add(edgeKey(a, b)); }
    function expandPolyline(points) {
      const out = [{ x: points[0].x, y: points[0].y }];
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        let x = a.x, y = a.y;
        const dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
        while (x !== b.x || y !== b.y) {
          x += dx; y += dy;
          out.push({ x, y });
        }
      }
      return out;
    }
    function registerPreexistingPath(pts) {
      const arr = expandPolyline(pts);
      for (let i = 1; i < arr.length; i++) addWireEdge(arr[i - 1], arr[i]);
      for (let i = 1; i < arr.length - 1; i++) {
        const p = arr[i - 1], q = arr[i], r = arr[i + 1];
        const k = vertexKey(q.x, q.y);
        const straight = (p.x === q.x && q.x === r.x) ? 'V' : (p.y === q.y && q.y === r.y) ? 'H' : 'corner';
        if (wireVerts.has(k)) {
          const old = wireVerts.get(k);
          wireVerts.set(k, (old === 'H' && straight === 'V') || (old === 'V' && straight === 'H') ? 'cross' : 'corner');
        } else wireVerts.set(k, straight);
      }
      return arr;
    }

    const compDraws = [];
    comps.forEach(c => {
      const info = compInfo.get(c.id);
      const A = nodeTrack(info.aKey), B = nodeTrack(info.bKey);
      const ax = c.orient === 'h' ? 1 : 0, ay = c.orient === 'h' ? 0 : 1;
      const ox = c.orient === 'h' ? 0 : c.lane, oy = c.orient === 'h' ? c.lane : 0;
      const A2 = { x: A.x + ox, y: A.y + oy };
      const B2 = { x: B.x + ox, y: B.y + oy };
      const center = { x: (A.x + B.x) / 2 + ox, y: (A.y + B.y) / 2 + oy };

      if (c.type === 'jumper') {
        const pts = c.lane === 0 ? [A, B] : [A, A2, B2, B];
        const arr = registerPreexistingPath(pts);
        jumperPaths.push(expandPolyline(pts));
        return;
      }

      // Main segment A2 -> B2 (4 grid steps); center = symbol body
      blocked.add(vertexKey(center.x, center.y));
      if (c.lane !== 0) {
        blocked.add(vertexKey(A2.x, A2.y));
        blocked.add(vertexKey(B2.x, B2.y));
      }
      const softOri = c.orient === 'h' ? 'H' : 'V';
      const p1 = { x: A2.x + ax, y: A2.y + ay };
      const p3 = { x: A2.x + 3 * ax, y: A2.y + 3 * ay };
      softOcc.set(vertexKey(p1.x, p1.y), softOri);
      softOcc.set(vertexKey(p3.x, p3.y), softOri);
      compDraws.push({ c, info, A, B, A2, B2, center, angle: c.orient === 'h' ? 0 : 90, lane: c.lane });
    });

    /* ---------- Cable routing (A*) ---------- */
    function buildBaseOccupancy() {
      return {
        edges: new Set(wireEdges),
        verts: new Map(wireVerts)
      };
    }
    function endpointCoord(ep) {
      if (ep.kind === 'hole') return nodeTrack(ep.nodeKey);
      const l = placedByDev.get(ep.devId);
      return l ? l.pinByTerm[ep.termId] : null;
    }
    const routable = [];
    cables.forEach(cb => {
      const p = endpointCoord(cb.a), q = endpointCoord(cb.b);
      if (!p || !q) return;
      if (sameGrid(p, q)) return;
      routable.push({
        cable: cb, start: { x: p.x, y: p.y }, target: { x: q.x, y: q.y },
        dist: Math.abs(p.x - q.x) + Math.abs(p.y - q.y)
      });
    });

    function routeOne(start, target, occ) {
      const sk = vertexKey(start.x, start.y), tk = vertexKey(target.x, target.y);
      const heap = new MinHeap();
      const gScore = new Map(), came = new Map();
      const startState = sk + '|s';
      gScore.set(startState, 0);
      heap.push({ x: start.x, y: start.y, dir: -1, g: 0, f: Math.abs(start.x - target.x) + Math.abs(start.y - target.y), key: startState });
      let goalKey = null;
      while (heap.a.length) {
        const cur = heap.pop();
        if (cur.g > (gScore.get(cur.key) ?? Infinity) + 1e-9) continue;
        if (cur.x === target.x && cur.y === target.y) { goalKey = cur.key; break; }
        const ck = vertexKey(cur.x, cur.y);
        let forced = null;
        const cOcc = occ.verts.get(ck);
        if (cOcc === 'H' && (cur.dir === 1 || cur.dir === 3)) forced = cur.dir;
        else if (cOcc === 'V' && (cur.dir === 0 || cur.dir === 2)) forced = cur.dir;

        for (let d = 0; d < 4; d++) {
          if (forced !== null && d !== forced) continue;
          if (cur.dir !== -1 && d === (cur.dir + 2) % 4) continue;
          const nx = cur.x + DX[d], ny = cur.y + DY[d];
          if (nx < 0 || ny < 0 || nx >= GW || ny >= GH) continue;
          const nk = vertexKey(nx, ny);
          if (blocked.has(nk)) continue;
          if (nk !== sk && reserved.has(nk) && nk !== tk) continue;
          const eb = { x: nx, y: ny };
          if (occ.edges.has(edgeKey({ x: cur.x, y: cur.y }, eb))) continue;
          const nOcc = occ.verts.get(nk);
          let add = 1;
          if (nOcc) {
            if (nk === tk) continue;
            const horizMove = d === 0 || d === 2;
            if ((nOcc === 'H' && !horizMove) || (nOcc === 'V' && horizMove)) add += CROSS_COST;
            else continue;
          }
          const sOcc = softOcc.get(nk);
          if (sOcc) {
            const horizMove = d === 0 || d === 2;
            const along = (sOcc === 'H' && horizMove) || (sOcc === 'V' && !horizMove);
            if (!along) add += SOFT_CROSS_COST;
          }
          if (cur.dir !== -1 && d !== cur.dir) {
            add += BEND_COST;
            if (softOcc.has(ck)) add += SOFT_TURN_COST;
          }
          const ng = cur.g + add;
          const nkey = nk + '|' + d;
          if (ng + 1e-9 < (gScore.get(nkey) ?? Infinity)) {
            gScore.set(nkey, ng);
            came.set(nkey, cur);
            const h = Math.abs(nx - target.x) + Math.abs(ny - target.y);
            heap.push({ x: nx, y: ny, dir: d, g: ng, f: ng + h, key: nkey });
          }
        }
      }
      if (!goalKey) return null;
      const path = [];
      let st = goalKey;
      while (st) {
        const parts = st.split('|');
        const xy = parts[0].split(',');
        path.push({ x: Number(xy[0]), y: Number(xy[1]) });
        if (st === startState) break;
        st = came.get(st).key;
      }
      path.reverse();
      return { path, cost: gScore.get(goalKey) };
    }

    function commitPath(path, occ) {
      for (let i = 1; i < path.length; i++) occ.edges.add(edgeKey(path[i - 1], path[i]));
      for (let i = 1; i < path.length - 1; i++) {
        const p = path[i - 1], q = path[i], r = path[i + 1];
        const k = vertexKey(q.x, q.y);
        const straight = (p.x === q.x && q.x === r.x) ? 'V' : (p.y === q.y && q.y === r.y) ? 'H' : 'corner';
        if (occ.verts.has(k)) {
          const old = occ.verts.get(k);
          occ.verts.set(k, (old === 'H' && straight === 'V') || (old === 'V' && straight === 'H') ? 'cross' : 'corner');
        } else {
          occ.verts.set(k, straight === 'corner' ? 'corner' : straight);
        }
      }
    }

    function runRouting(order) {
      const occ = buildBaseOccupancy();
      const result = new Map();
      let total = 0;
      for (const item of order) {
        const res = routeOne(item.start, item.target, occ);
        if (!res) return null;
        commitPath(res.path, occ);
        result.set(item.cable.id + ':' + item.cable.orig, res.path);
        total += res.cost;
      }
      return { paths: result, total };
    }
    // Try several orders and take the one with the lowest total cost.
    let routed = null;
    if (routable.length) {
      const orders = [
        routable.slice(),
        routable.slice().sort((a, b) => a.dist - b.dist || a.cable.orig - b.cable.orig),
        routable.slice().sort((a, b) => b.dist - a.dist || a.cable.orig - b.cable.orig)
      ];
      // Cables with a device terminal first (space is tightest there)
      orders.push(routable.slice().sort((a, b) => {
        const at = (a.cable.a.kind === 'term' || a.cable.b.kind === 'term') ? 0 : 1;
        const bt = (b.cable.a.kind === 'term' || b.cable.b.kind === 'term') ? 0 : 1;
        return at - bt || b.dist - a.dist || a.cable.orig - b.cable.orig;
      }));
      for (const ord of orders) {
        const r = runRouting(ord);
        if (r && (!routed || r.total < routed.total - 1e-6)) routed = r;
      }
    }
    if (!routed) routed = { paths: new Map(), total: 0 };

    /* ---------- Connection degrees for T-junctions ---------- */
    const branches = new Map();
    function addBranch(p) {
      const k = vertexKey(p.x, p.y);
      branches.set(k, (branches.get(k) || 0) + 1);
    }
    compDraws.forEach(cd => { addBranch(cd.A); addBranch(cd.B); });
    jumperPaths.forEach(arr => { addBranch(arr[0]); addBranch(arr[arr.length - 1]); });
    layouts.forEach(l => {
      Object.keys(l.pinByTerm).forEach(t => addBranch(l.pinByTerm[t]));
    });
    routed.paths.forEach(path => {
      if (!path || path.length < 2) return;
      addBranch(path[0]); addBranch(path[path.length - 1]);
    });

    assignDesignators(compDraws, layouts);
    // Keys of the jumpers for the later animation.
    jumperPaths.forEach((arr, idx) => {
      const c = comps.filter(x => x.type === 'jumper')[idx];
      arr.key = c ? 'j:' + c.id : 'j:' + idx;
    });

    return {
      GW, GH, compDraws, jumperPaths, layouts, cables, routed, branches, ignoredCables,
      routableCount: routable.length,
      nodeMap, compInfo, devById, rawDevs
    };
  }

  /* ---------- Overview arrangement ---------- */
  function UnionFind() { this.p = Object.create(null); }
  UnionFind.prototype.add = function (k) {
    if (!(k in this.p)) this.p[k] = k;
    return k;
  };
  UnionFind.prototype.find = function (k) {
    this.add(k);
    let r = k;
    while (this.p[r] !== r) r = this.p[r];
    while (this.p[k] !== k) { const n = this.p[k]; this.p[k] = r; k = n; }
    return r;
  };
  UnionFind.prototype.union = function (a, b) {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.p[rb] = ra;
  };

  // All ideally conducting paths (cables, jumpers, chains through empty
  // crosses) are condensed into electrical nodes. What remains
  // are only the components as edges between these nodes.
  function buildTidyModel(board) {
    const allComps = Array.from(board.compInfo.values()).map(x => x.c);
    const uf = new UnionFind();
    board.nodeMap.forEach((n, k) => uf.add(k));
    function ufKey(ep) { return ep.kind === 'hole' ? ep.nodeKey : ep.key; }
    board.cables.forEach(cb => {
      const a = ufKey(cb.a), b = ufKey(cb.b);
      uf.add(a); uf.add(b); uf.union(a, b);
    });
    allComps.forEach(c => {
      if (c.type !== 'jumper') return;
      const info = board.compInfo.get(c.id);
      uf.add(info.aKey); uf.add(info.bKey);
      uf.union(info.aKey, info.bKey);
    });
    board.rawDevs.forEach(d => termPair(d).forEach(t => uf.add('t:' + d.id + ':' + t)));

    const entities = [];
    allComps.forEach(c => {
      if (c.type === 'jumper') return;
      const info = board.compInfo.get(c.id);
      entities.push({ kind: 'component', id: c.id, c, roots: [uf.find(info.aKey), uf.find(info.bKey)] });
    });
    board.rawDevs.forEach(d => {
      const pair = termPair(d);
      if (!pair.length) return;
      entities.push({
        kind: 'device', id: d.id, d,
        roots: [uf.find('t:' + d.id + ':' + pair[0]), uf.find('t:' + d.id + ':' + pair[1])]
      });
    });

    const tagById = new Map();
    board.compDraws.forEach(cd => { if (cd.designator) tagById.set('c:' + cd.c.id, cd.designator); });
    board.layouts.forEach(l => { if (l.designator) tagById.set('d:' + l.id, l.designator); });
    const boardComp = new Map(board.compDraws.map(cd => [cd.c.id, cd]));
    const boardDev = new Map(board.layouts.map(l => [l.id, l]));
    entities.forEach(e => {
      const seed = e.kind === 'component' ? boardComp.get(e.id) : boardDev.get(e.id);
      const p = seed ? (e.kind === 'component' ? seed.center : { x: seed.cx, y: seed.cy }) : null;
      e.x = p ? p.x : M + 2; e.y = p ? p.y : M + 2;
    });

    const hubs = new Map();
    entities.forEach(e => e.roots.forEach(r => {
      if (!hubs.has(r)) hubs.set(r, { key: r, x: 0, y: 0, deg: 0, edges: [] });
      const h = hubs.get(r);
      h.x += e.x; h.y += e.y; h.deg++; h.edges.push(e);
    }));
    hubs.forEach(h => { h.x /= h.deg; h.y /= h.deg; });
    return { entities, hubs, tagById, board, allComps, uf };
  }

  /* ---------- Overview layout: nets as columns, components as rows ---------- */
  // Two components can share a row if their column intervals
  // touch at most at one opposite boundary: then their leads meet
  // at the same rail (T-node). Only overlaps
  // and intervals with the same boundary (both coming from the same side)
  // force separate rows.
  function spansConflict(lo, hi, olo, ohi) {
    if (hi < olo || ohi < lo) return false;
    return !(hi === olo || ohi === lo);
  }

  // Barycentric ordering of the nets: nets that are often connected
  // to each other end up adjacent. This is the standard heuristic from Sugiyama layers.
  function orderNets(m) {
    const { entities, hubs } = m;
    const keys = Array.from(hubs.keys()).sort();
    function permutations(arr) {
      if (arr.length > 7) return [arr, arr.slice().reverse(), arr.slice(1).concat(arr[0])];
      if (arr.length <= 1) return [arr];
      const out = [];
      arr.forEach((v, i) => {
        permutations(arr.slice(0, i).concat(arr.slice(i + 1))).forEach(rest => out.push([v].concat(rest)));
      });
      return out;
    }
    function evaluate(order) {
      // Column spacing = width of a component (4 grid units), so that
      // terminal and net rail coincide exactly (no short stubs).
      const col = new Map(order.map((k, i) => [k, M + 2 + i * 4]));
      const tracks = [], plan = [];
      entities.forEach(e => {
        const c1 = col.get(e.roots[0]), c2 = col.get(e.roots[1]);
        const lo = Math.min(c1, c2), hi = Math.max(c1, c2);
        let row = 0;
        while (tracks[row] && tracks[row].some(o => spansConflict(lo, hi, o.lo, o.hi))) row++;
        if (!tracks[row]) tracks[row] = [];
        tracks[row].push({ lo, hi });
        plan.push({ e, row, lo, hi });
      });
      const rowOf = new Map(plan.map(p => [p.e, p.row]));
      const span = new Map();
      hubs.forEach(h => {
        const rows = [];
        entities.forEach(e => e.roots.forEach(r => { if (r === h.key) rows.push(rowOf.get(e)); }));
        span.set(h.key, rows.length ? [Math.min.apply(null, rows), Math.max.apply(null, rows)] : null);
      });
      let cost = tracks.length * 1.5;
      plan.forEach(p => {
        hubs.forEach(h => {
          if (p.e.roots.indexOf(h.key) >= 0) return;
          const c = col.get(h.key), s = span.get(h.key);
          if (c > p.lo && c < p.hi && s && p.row >= s[0] && p.row <= s[1]) cost += 12;
        });
        cost += (p.hi - p.lo) * 0.12;
      });
      return { cost, col };
    }
    let best = null;
    permutations(keys).forEach(order => {
      const res = evaluate(order);
      if (!best || res.cost < best.cost - 1e-9) best = res;
    });
    hubs.forEach(h => { h.col = best.col.get(h.key); h.x = h.col; h.y = 0; });
    return best.col;
  }

  // Place components in rows whose column intervals do not overlap.
  // This avoids component overlaps and duplicate conductors.
  function placeComponents(m) {
    const tracks = [];
    m.entities.forEach(e => {
      const c1 = m.hubs.get(e.roots[0]).col, c2 = m.hubs.get(e.roots[1]).col;
      const lo = Math.min(c1, c2), hi = Math.max(c1, c2);
      let row = 0;
      while (tracks[row] && tracks[row].some(o => spansConflict(lo, hi, o.lo, o.hi))) row++;
      if (!tracks[row]) tracks[row] = [];
      e.row = row; e.lo = lo; e.hi = hi;
      e.x = (c1 + c2) / 2;
      // First row just below the title/subtitle so that no empty
      // strip appears at the top (compensation is done in renderSvg via padTop).
      e.y = M - 1 + row * 5;
      e.angle = c2 >= c1 ? 0 : 180;
      e.ax = 1; e.ay = 0;
      tracks[row].push(e);
    });
    return tracks.length;
  }

  function buildTidyCtx(board) {
    const m = buildTidyModel(board);
    orderNets(m);
    const rows = placeComponents(m);
    const { entities, hubs, tagById } = m;
    const compDraws = [], layouts = [];
    const routedPaths = new Map(), branches = new Map();
    const attach = (h, e, point) => {
      const k = vertexKey(point.x, point.y);
      const list = branches.get(k) || [];
      list.push(e.id);
      branches.set(k, list);
    };
    entities.forEach(e => {
      const center = { x: e.x, y: e.y };
      let A, B;
      if (e.kind === 'component') {
        A = { x: e.x - 2, y: e.y };
        B = { x: e.x + 2, y: e.y };
        compDraws.push({
          c: e.c, info: board.compInfo.get(e.c.id), A, B, A2: A, B2: B, center,
          angle: e.angle, lane: 0, designator: tagById.get('c:' + e.c.id)
        });
      } else {
        A = e.angle === 0 ? { x: e.x - 1, y: e.y } : { x: e.x + 1, y: e.y };
        B = e.angle === 0 ? { x: e.x + 1, y: e.y } : { x: e.x - 1, y: e.y };
        const pair = termPair(e.d);
        const pinByTerm = { [pair[0]]: A, [pair[1]]: B };
        layouts.push({
          id: e.d.id, d: e.d, cx: e.x, cy: e.y, angle: e.angle,
          pins: pinByTerm, pinByTerm, pair, designator: tagById.get('d:' + e.d.id)
        });
      }
      // Components are symmetric: choose the terminal on the correct side there
      // so that the lead does not run through the symbol body.
      // Devices (battery, meter) are polarized: A belongs to roots[0]
      // and B to roots[1]; rotation must not swap the assignment,
      // otherwise a conductor runs right through the device.
      const termA = e.kind === 'component' && e.angle !== 0 ? B : A;
      const termB = e.kind === 'component' && e.angle !== 0 ? A : B;
      const netA = hubs.get(e.roots[0]), netB = hubs.get(e.roots[1]);
      const pointA = { x: netA.col, y: e.y }, pointB = { x: netB.col, y: e.y };
      if (Math.abs(termA.x - pointA.x) > 1e-6) {
        routedPaths.set('t:' + e.id + ':a', [termA, pointA]);
      }
      if (Math.abs(termB.x - pointB.x) > 1e-6) {
        routedPaths.set('t:' + e.id + ':b', [termB, pointB]);
      }
      attach(netA, e, pointA);
      attach(netB, e, pointB);
    });

    // Each net is drawn as a vertical rail between its connection points.
    // The extent is calculated from the actually used positions
    // so that the SVG contains no empty rows/grid columns at the edges.
    let maxX = 0, maxY = 0;
    entities.forEach(e => {
      maxX = Math.max(maxX, e.x + 2);
      maxY = Math.max(maxY, e.y);
    });
    const railSegs = new Map();   // "x,y" -> number of adjacent rail segments
    hubs.forEach(h => {
      const pts = [];
      entities.forEach(e => {
        e.roots.forEach(r => { if (r === h.key) pts.push({ x: h.col, y: e.y }); });
      });
      const uniq = [];
      pts.sort((a, b) => a.y - b.y).forEach(p => {
        if (!uniq.length || p.y !== uniq[uniq.length - 1].y) uniq.push(p);
      });
      if (uniq.length >= 2) routedPaths.set('rail:' + h.key, uniq);
      maxX = Math.max(maxX, h.col);
      for (let i = 1; i < uniq.length; i++) {
        [uniq[i - 1], uniq[i]].forEach(pt => {
          const k = vertexKey(pt.x, pt.y);
          railSegs.set(k, (railSegs.get(k) || 0) + 1);
        });
      }
    });
    // Only real branches (three or more conductors) get a dot.
    // On a rail, the segments above and below count as well.
    const branchCounts = new Map();
    const allPoints = new Set(Array.from(branches.keys()).concat(Array.from(railSegs.keys())));
    allPoints.forEach(k => {
      branchCounts.set(k, (branches.get(k) || []).length + (railSegs.get(k) || 0));
    });

    return {
      GW: Math.ceil(maxX) + 3, GH: Math.ceil(maxY) + 3,
      compDraws, jumperPaths: [], layouts, cables: [], branches: branchCounts,
      routed: { paths: routedPaths, total: 0 }, ignoredCables: 0,
      routableCount: routedPaths.size, tidy: true
    };
  }

  function buildBoth(data) {
    const boardCtx = buildBoardCtx(data);
    if (!boardCtx) return { ok: false, error: 'Noch keine Schaltung vorhanden.' };
    return { ok: true, board: renderSvg(boardCtx), tidy: renderSvg(buildTidyCtx(boardCtx)) };
  }
  function build(data, mode) {
    const both = buildBoth(data);
    if (!both.ok) return both;
    return mode === 'tidy' ? both.tidy : both.board;
  }

  /* ---------- Crossings: small bridge arcs ---------- */
  // All drawn conductors (component terminals, jumpers, cables) are
  // split into parallel grid segments. When a horizontal one meets a
  // vertical segment, the conductor drawn later gets an arc.
  function collectCrossings(compDraws, jumperPaths, routed, gs) {
    const paths = [];
    function add(key, points, rank) {
      if (points && points.length >= 3) paths.push({ key, points, rank });
    }
    compDraws.forEach((cd, idx) => {
      const a = cd.A2, b = cd.B2;
      const steps = Math.round(Math.abs(b.x - a.x) + Math.abs(b.y - a.y));
      if (steps < 1) return;
      const sx = Math.sign(b.x - a.x), sy = Math.sign(b.y - a.y);
      const pts = [];
      for (let k = 0; k <= steps; k++) pts.push({ x: a.x + sx * k, y: a.y + sy * k });
      add('lead' + idx, pts, 1);
    });
    jumperPaths.forEach((pts, idx) => add('jump' + idx, pts, 2));
    let n = 0;
    routed.paths.forEach(path => add('cable' + (n++), path, 3 + n));

    const straight = new Map();
    paths.forEach(p => {
      for (let i = 1; i < p.points.length - 1; i++) {
        const a = p.points[i - 1], b = p.points[i], c = p.points[i + 1];
        let ori = null;
        if (Math.abs(a.y - b.y) < 1e-6 && Math.abs(b.y - c.y) < 1e-6
          && Math.abs(a.x - b.x) > 1e-6) ori = 'H';
        else if (Math.abs(a.x - b.x) < 1e-6 && Math.abs(b.x - c.x) < 1e-6
          && Math.abs(a.y - b.y) > 1e-6) ori = 'V';
        if (!ori) continue;
        const k = vertexKey(b.x, b.y);
        if (!straight.has(k)) straight.set(k, []);
        straight.get(k).push({ path: p, index: i, ori, point: b });
      }
    });

    const bridgesByPath = new Map(), bridges = [];
    straight.forEach(list => {
      if (!list.some(e => e.ori === 'H') || !list.some(e => e.ori === 'V')) return;
      let over = list[0];
      list.forEach(e => { if (e.path.rank > over.path.rank) over = e; });
      // Only real drawn conductors get an arc; the virtual
      // component lead paths serve only for detection.
      if (!/^(cable|jump)/.test(over.path.key)) return;
      const b = over.path.points[over.index];
      const c = over.path.points[over.index + 1];
      const ux = Math.sign(c.x - b.x) || 0, uy = Math.sign(c.y - b.y) || 0;
      const off = BRIDGE_R / gs;  // radius in pixels -> grid units
      const before = { x: b.x - ux * off, y: b.y - uy * off };
      const after = { x: b.x + ux * off, y: b.y + uy * off };
      const sweep = (over.ori === 'H' ? ux > 0 : uy > 0) ? 1 : 0;
      if (!bridgesByPath.has(over.path.key)) bridgesByPath.set(over.path.key, new Map());
      bridgesByPath.get(over.path.key).set(over.index, { before, after });
      bridges.push({ before, after, sweep });
    });
    return { bridgesByPath, bridges };
  }

  function wirePathD(points, bridgeMap, px, py) {
    let d = 'M ' + px(points[0]).toFixed(1) + ' ' + py(points[0]).toFixed(1);
    for (let i = 1; i < points.length; i++) {
      const br = bridgeMap && bridgeMap.get(i);
      if (br) {
        d += ' L ' + px(br.before).toFixed(1) + ' ' + py(br.before).toFixed(1)
          + ' M ' + px(br.after).toFixed(1) + ' ' + py(br.after).toFixed(1);
      } else {
        d += ' L ' + px(points[i]).toFixed(1) + ' ' + py(points[i]).toFixed(1);
      }
    }
    return d;
  }

  /* ---------- SVG output ---------- */
  function renderSvg(ctx) {
    const { GW, GH, compDraws, jumperPaths, layouts, routed, branches } = ctx;
    // Overview: narrower grid and larger symbols so that the drawing
    // is more compact and the circuit is easier to read.
    const gs = ctx.tidy ? TIDY_S : S;
    const sym = ctx.tidy ? TIDY_SYM : 1;
    const padTop = ctx.tidy ? 30 : PAD_TOP;
    const lead = 2 * gs;   // lead end of the plug-in components: lies on the rail
    const devLead = gs;    // lead end of the devices (battery, meter)
    const n = v => (v * sym).toFixed(1);   // symbol scale
    const p = v => v.toFixed(1);           // pixel scale (conductor)
    const gridW = (GW - 1) * gs, gridH = (GH - 1) * gs;
    const width = gridW + 2 * PAD_X;
    const height = gridH + padTop + PAD_BOT;
    const px = p => (p.x * gs);
    const py = p => (p.y * gs);
    function pathD(points) {
      return points.map((p, i) => (i ? 'L' : 'M') + ' ' + px(p).toFixed(1) + ' ' + py(p).toFixed(1)).join(' ');
    }
    function localPoint(l, lx, ly) {
      const a = l.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      return { x: l.cx * gs + lx * c - ly * s, y: l.cy * gs + lx * s + ly * c };
    }
    function text(x, y, str, cls, anchor, extra, key) {
      return '<text x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" class="' + cls + '"'
        + (key ? ' data-key="' + key + '"' : '')
        + (anchor ? ' text-anchor="' + anchor + '"' : '')
        + (extra ? ' ' + extra : '') + '>' + esc(str) + '</text>';
    }
    // Designator with subscript number: L1 -> L<tspan>1</tspan>
    function designator(x, y, tag, cls, anchor, extra, key) {
      const m = String(tag || '').match(/^([A-ZΩ]+)(\d+)$/);
      const body = m
        ? esc(m[1]) + '<tspan class="idx">' + m[2] + '</tspan>'
        : esc(tag || '');
      return '<text x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" class="' + cls + '"'
        + (key ? ' data-key="' + key + '"' : '')
        + (anchor ? ' text-anchor="' + anchor + '"' : '')
        + (extra ? ' ' + extra : '') + '>' + body + '</text>';
    }
    const crossings = collectCrossings(compDraws, jumperPaths, routed, gs);

    const out = [];
    out.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height
      + '" viewBox="0 0 ' + width + ' ' + height + '">');
    out.push('<style>'
      + '.wire{fill:none;stroke:#1f2933;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}'
      + '.lead{fill:none;stroke:#1f2933;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}'
      + '.sym{fill:#fff;stroke:#1f2933;stroke-width:2.8;stroke-linejoin:round}'
      + '.blade{fill:none;stroke:#1f2933;stroke-width:3;stroke-linecap:round}'
      + '.dot{fill:#1f2933}'
      + '.title{font:700 22px system-ui,-apple-system,"Segoe UI",sans-serif;fill:#123247}'
      + '.sub{font:400 12px system-ui,-apple-system,"Segoe UI",sans-serif;fill:#6b7c88}'
      + '.lbl{font:600 15px system-ui,-apple-system,"Segoe UI",sans-serif;fill:#1f2933;'
      + 'paint-order:stroke;stroke:#fff;stroke-width:5px;stroke-linejoin:round}'
      + '.val{font:700 15px system-ui,-apple-system,"Segoe UI",sans-serif;fill:#1f2933;'
      + 'paint-order:stroke;stroke:#fff;stroke-width:5px;stroke-linejoin:round}'
      + '.tiny{font:700 14px system-ui,-apple-system,"Segoe UI",sans-serif;fill:#1f2933;'
      + 'paint-order:stroke;stroke:#fff;stroke-width:4px;stroke-linejoin:round}'
      + '.small{font:400 12px system-ui,-apple-system,"Segoe UI",sans-serif;fill:#4b5c68;'
      + 'paint-order:stroke;stroke:#fff;stroke-width:4px;stroke-linejoin:round}'
      + '.idx{font-size:0.72em;baseline-shift:sub}'
      + '.glyph{font:700 19px system-ui,-apple-system,"Segoe UI",sans-serif;fill:#1f2933}'
      + '</style>');
    out.push('<rect x="0" y="0" width="' + width + '" height="' + height + '" fill="#ffffff"/>');
    out.push(text(PAD_X, 32, 'Schaltskizze', 'title'));
    out.push(text(PAD_X, 51, 'Automatisch aus der Steckbrett-Anordnung erstellt · Steckbrücken sind durchgehende Verbindungen',
      'sub'));
    out.push('<g transform="translate(' + PAD_X + ' ' + padTop + ')">');

    // Conductors: cables and jumpers (identical as continuous connections)
    out.push('<g id="wires">');
    jumperPaths.forEach((arr, idx) => {
      if (arr.length >= 2) {
        out.push('<path class="wire" data-key="w:' + (arr.key || ('j' + idx)) + '" d="'
          + wirePathD(arr, crossings.bridgesByPath.get('jump' + idx), px, py) + '"/>');
      }
    });
    let wi = 0;
    routed.paths.forEach((path, key) => {
      if (path && path.length >= 2) {
        out.push('<path class="wire" data-key="w:' + key + '" d="'
          + wirePathD(path, crossings.bridgesByPath.get('cable' + (wi++)), px, py) + '"/>');
      }
    });
    out.push('</g>');

    // Plug-in components (resistor as rectangle, bulb as circle with cross, switch)
    out.push('<g id="components">');
    compDraws.forEach(cd => {
      const c = cd.c;
      const cx = px(cd.center), cy = py(cd.center);
      // The corner lane comes from the build view; in the overview there are
      // no lanes, there cd.lane = 0 (otherwise short stubs remain on the
      // terminals).
      const lane = cd.lane || 0;
      const yoff = (c.orient === 'h' ? -lane : lane) * gs;
      const tag = cd.designator || (c.type === 'bulb' ? 'L?' : c.type === 'resistor' ? 'R?' : 'S?');
      let half, body, value = '';
      if (c.type === 'resistor') {
        half = 31 * sym;
        body = '<rect class="sym" x="' + n(-31) + '" y="' + n(-12) + '" width="' + n(62)
          + '" height="' + n(24) + '" rx="' + n(1.5) + '"/>';
        value = fmtOhm(c.resistance);
      } else if (c.type === 'bulb') {
        half = 20 * sym;
        const r = 20 * sym, d = r * Math.SQRT1_2;
        body = '<circle class="sym" cx="0" cy="0" r="' + n(20) + '"/>'
          + '<path class="lead" d="M ' + p(-d) + ' ' + p(-d)
          + ' L ' + p(d) + ' ' + p(d)
          + ' M ' + p(-d) + ' ' + p(d)
          + ' L ' + p(d) + ' ' + p(-d) + '"/>';
      } else {
        // Always draw switches open in the schematic
        half = 22 * sym;
        body = '<path class="blade" d="M ' + n(-22) + ' 0 L ' + n(14) + ' ' + n(-27) + '"/>'
          + '<circle class="sym" cx="' + n(-22) + '" cy="0" r="' + n(3.6) + '"/>'
          + '<circle class="sym" cx="' + n(22) + '" cy="0" r="' + n(3.6) + '"/>';
      }
      out.push('<g data-key="c:' + c.id + '" transform="translate(' + cx.toFixed(1) + ' '
        + cy.toFixed(1) + ') rotate(' + cd.angle + ')">');
      out.push('<path class="lead" d="M ' + p(-lead) + ' ' + yoff + ' L ' + p(-lead)
        + ' 0 L ' + p(-half) + ' 0"/>');
      out.push('<path class="lead" d="M ' + p(half) + ' 0 L ' + p(lead)
        + ' 0 L ' + p(lead) + ' ' + yoff + '"/>');
      out.push(body);
      out.push('</g>');
      if (cd.angle % 180 === 0) {
        const up = (c.type === 'switch' ? 34 : 30) * sym;
        out.push(designator(cx, cy - up, tag, 'lbl', 'middle', '', 'c:' + c.id + ':tag'));
        if (value) out.push(text(cx, cy + up, value, 'small', 'middle', '', 'c:' + c.id + ':val'));
      } else {
        out.push(designator(cx + 34 * sym, cy - 8 * sym, tag, 'lbl', 'start', ' dy=".35em"', 'c:' + c.id + ':tag'));
        if (value) out.push(text(cx + 34 * sym, cy + 10 * sym, value, 'small', 'start', ' dy=".35em"', 'c:' + c.id + ':val'));
      }
    });
    out.push('</g>');

    // Batterien und Multimeter
    out.push('<g id="devices">');
    layouts.forEach(l => {
      const d = l.d;
      const cx = l.cx * gs, cy = l.cy * gs;
      if (d.type === 'battery') {
        out.push('<g data-key="d:' + d.id + '" transform="translate(' + cx + ' '
          + cy + ') rotate(' + l.angle + ')">');
        out.push('<path class="lead" d="M ' + p(-devLead) + ' 0 L ' + n(-5) + ' 0"/>');
        out.push('<path class="lead" d="M ' + n(5) + ' 0 L ' + p(devLead) + ' 0"/>');
        out.push('<line x1="' + n(-5) + '" y1="' + n(-24) + '" x2="' + n(-5) + '" y2="' + n(24)
          + '" stroke="#1f2933" stroke-width="' + n(2.8) + '" stroke-linecap="round"/>');
        out.push('<line x1="' + n(5) + '" y1="' + n(-13) + '" x2="' + n(5) + '" y2="' + n(13)
          + '" stroke="#1f2933" stroke-width="' + n(6) + '" stroke-linecap="round"/>');
        out.push('</g>');
        const pPlus = localPoint(l, -13 * sym, -17 * sym), pMinus = localPoint(l, 13 * sym, -17 * sym);
        out.push(text(pPlus.x, pPlus.y, '+', 'tiny', 'middle', '', 'd:' + d.id + ':plus'));
        out.push(text(pMinus.x, pMinus.y, '−', 'tiny', 'middle', '', 'd:' + d.id + ':minus'));
        const bTag = l.designator || 'B?';
        const tagOff = 38 * sym, valOff = 37 * sym;
        if (l.angle % 180 === 0) {
          out.push(designator(cx, cy - tagOff, bTag, 'lbl', 'middle', '', 'd:' + d.id + ':tag'));
          out.push(text(cx, cy + valOff, fmtV(d.voltage || 4.5), 'small', 'middle', '', 'd:' + d.id + ':val'));
        } else {
          out.push(designator(cx - tagOff, cy, bTag, 'lbl', 'end', ' dy=".35em"', 'd:' + d.id + ':tag'));
          out.push(text(cx + valOff, cy, fmtV(d.voltage || 4.5), 'small', 'start', ' dy=".35em"', 'd:' + d.id + ':val'));
        }
      } else {
        out.push('<g data-key="d:' + d.id + '" transform="translate(' + cx + ' '
          + cy + ') rotate(' + l.angle + ')">');
        out.push('<path class="lead" d="M ' + p(-devLead) + ' 0 L ' + n(-20) + ' 0"/>');
        out.push('<path class="lead" d="M ' + n(20) + ' 0 L ' + p(devLead) + ' 0"/>');
        out.push('<circle class="sym" cx="0" cy="0" r="' + n(20) + '"/>');
        out.push('</g>');
        // Nur der Buchstabe im Kreis, keine weitere Beschriftung.
        const glyph = d.mode === 'ohm' ? 'Ω' : d.mode === 'V' ? 'V' : 'A';
        out.push(text(cx, cy, glyph, 'glyph', 'middle', ' dy=".35em"', 'd:' + d.id + ':glyph'));
      }
    });
    out.push('</g>');

    // Verbindungspunkte (T-Verzweigungen / mehrere Leiter an einem Anschluss)
    out.push('<g id="junctions">');
    branches.forEach((count, key) => {
      if (count < 3) return;
      const parts = key.split(',');
      const x = Number(parts[0]) * gs, y = Number(parts[1]) * gs;
      out.push('<circle class="dot" data-key="j:' + key + '" cx="' + x + '" cy="' + y + '" r="4"/>');
    });
    out.push('</g>');

    // Tunnelboegen zuletzt zeichnen, damit sie ueber den unteren Leitungen liegen
    out.push('<g id="tunnels">');
    crossings.bridges.forEach(b => {
      out.push('<path class="wire" d="M ' + px(b.before).toFixed(1) + ' ' + py(b.before).toFixed(1)
        + ' A ' + BRIDGE_R + ' ' + BRIDGE_R + ' 0 0 ' + b.sweep + ' '
        + px(b.after).toFixed(1) + ' ' + py(b.after).toFixed(1) + '"/>');
    });
    out.push('</g>');
    out.push('</g></svg>');
    return {
      ok: true, svg: out.join(''), width, height,
      cables: routed.paths.size, totalCables: ctx.routableCount,
      components: compDraws.length, devices: layouts.length,
      jumpers: jumperPaths.length, ignoredCables: ctx.ignoredCables || 0,
      crossings: crossings.bridges.length
    };
  }

  function model(data) {
    const board = buildBoardCtx(data);
    if (!board) return { ok: false, error: 'Noch keine Schaltung vorhanden.' };
    const m = buildTidyModel(board);
    return {
      ok: true,
      nets: Array.from(m.hubs.keys()),
      entities: m.entities.map(e => ({ id: e.id, kind: e.kind, roots: e.roots.slice() }))
    };
  }
  window.SchematicBuilder = { build, buildBoth, model };
})();
