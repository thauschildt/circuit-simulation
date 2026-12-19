/*
 * circuit.js – small DC solver (Modified Nodal Analysis)
 * ------------------------------------------------------------------
 * Components and connections are modeled as nodes/elements.
 * Cables, jumpers and closed switches have a very
 * small resistance. Batteries are voltage sources. Standalone
 * devices (flat battery, multimeter) are integrated via their terminals
 * as nodes.
 * A "short circuit" occurs when the battery exceeds
 * a limit value.
 */
const CircuitSolver = (function () {
  const GMIN = 1e-8;        // leakage conductance to ground (makes the system solvable)
  const WIRE_R = 0.01;      // resistance of cable/jumper/closed switch
  const SHORT_LIMIT = 2.0;  // from here on: short circuit (amperes)

  const METER_V_R = 1e6;    // voltmeter: very high internal resistance
  const METER_MA_R = 1;     // 200-mA range: shunt resistance
  const METER_10A_R = 0.01; // 10-A range: shunt resistance
  const METER_OHM_V = 1.5;  // ohmmeter: internal battery
  const METER_OHM_R = 1000; // ohmmeter: series resistor

  function isOhm(c) { return c.type === 'multimeter' && c.mmMode === 'ohm'; }
  function isSource(c) { return c.type === 'battery' || isOhm(c); }
  function hasInternalR(c) {
    return isOhm(c) || (c.type === 'battery' && (c.internalResistance || 0) > 0);
  }
  // vab = V(COM) - V(measurement terminal). A positive reading means:
  // The measurement terminal has the higher potential (usual meter polarity).
  function setMeterReading(r, mode, I, vab, blown) {
    if (mode === 'V') r.reading = -vab;
    else if (mode === 'mA') r.reading = blown ? 0 : -I * 1000;
    else if (mode === '10A') r.reading = -I;
    else if (mode === 'ohm') r.reading = Math.abs(I) > 1e-7
      ? Math.abs(vab) / Math.abs(I) : Infinity;
  }

  /* Gaus elimination with partial pivoting */
  function solveLinear(A, z) {
    const n = z.length;
    const M = A.map((row, i) => row.concat([z[i]]));
    for (let col = 0; col < n; col++) {
      let piv = col;
      for (let r = col + 1; r < n; r++) {
        if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      }
      if (Math.abs(M[piv][col]) < 1e-15) continue; // singular -> variable stays 0
      if (piv !== col) { const tmp = M[col]; M[col] = M[piv]; M[piv] = tmp; }
      const pv = M[col][col];
      for (let r = col + 1; r < n; r++) {
        const f = M[r][col] / pv;
        if (f === 0) continue;
        for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
      }
    }
    const x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      let s = M[i][n];
      for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
      x[i] = Math.abs(M[i][i]) < 1e-15 ? 0 : s / M[i][i];
    }
    return x;
  }

  /**
   * solve(components, connections)
   * components: [{id, type, voltage, resistance, closed, mmMode, nodes:[k0,k1]}]
   * connections: [{id, aNode, bNode}]
   */
  function solve(components, connections) {
    // Nodes are hole groups of the board or individual device terminals.
    const nodeIndex = new Map();
    const terminals = [];
    function getNode(key) {
      let n = nodeIndex.get(key);
      if (n === undefined) {
        n = terminals.length;
        nodeIndex.set(key, n);
        terminals.push(key);
      }
      return n;
    }

    components.forEach(c => {
      getNode(c.nodes ? c.nodes[0] : c.id + '#0');
      getNode(c.nodes ? c.nodes[1] : c.id + '#1');
    });
    // Cable ends can also introduce new nodes (e.g. empty hole groups
    // or device terminals), so record them before determining the size.
    connections.forEach(w => {
      getNode(w.aNode || (w.a.compId + '#' + w.a.idx));
      getNode(w.bNode || (w.b.compId + '#' + w.b.idx));
    });
    const N = terminals.length;
    const sources = components.filter(isSource);
    // Ohmmeters and batteries with internal resistance need an internal node.
    const internalCount = sources.filter(hasInternalR).length;
    const size = N + sources.length + internalCount;
    if (size === 0) return emptyResult();

    const A = Array.from({ length: size }, () => new Array(size).fill(0));
    const z = new Array(size).fill(0);

    for (let i = 0; i < N; i++) A[i][i] += GMIN;

    function stampG(a, b, g) {
      if (a >= 0) A[a][a] += g;
      if (b >= 0) A[b][b] += g;
      if (a >= 0 && b >= 0) { A[a][b] -= g; A[b][a] -= g; }
    }
    // Voltage source between nMinus (-) and nPlus (+) with voltage V
    function stampV(nMinus, nPlus, V, k) {
      const u = N + k;
      if (nPlus >= 0)  { A[nPlus][u] += 1;  A[u][nPlus] += 1; }
      if (nMinus >= 0) { A[nMinus][u] -= 1; A[u][nMinus] -= 1; }
      z[u] += V;
    }

    const elems = [];
    components.forEach(c => {
      const a = getNode(c.nodes ? c.nodes[0] : c.id + '#0'); // terminal 0
      const b = getNode(c.nodes ? c.nodes[1] : c.id + '#1'); // terminal 1

      if (isSource(c)) {
        const k = sources.indexOf(c);
        const V = c.type === 'battery' ? c.voltage : METER_OHM_V;
        if (a === b) {
          // Both terminals in the same group -> direct short circuit
          elems.push({ c, a, b, isSource: true, k, degenerate: true });
        } else if (hasInternalR(c)) {
          // Thevenin equivalent: source + internal/series resistance as an internal node.
          const intIndex = sources.slice(0, k).filter(hasInternalR).length;
          const nInt = N + sources.length + intIndex;
          const rInt = isOhm(c) ? METER_OHM_R : c.internalResistance;
          stampG(a, nInt, 1 / rInt);
          stampV(b, nInt, V, k);
          elems.push({ c, a, b, isSource: true, k, sourceV: V });
        } else {
          stampV(b, a, V, k); // a is '+'
          elems.push({ c, a, b, isSource: true, k });
        }
        return;
      }

      let g = 0;
      if (c.type === 'resistor' || (c.type === 'bulb' && !c.blown)) {
        g = 1 / Math.max(0.1, c.resistance || 1);
      } else if ((c.type === 'switch' && c.closed) || c.type === 'jumper') {
        g = 1 / WIRE_R;
      } else if (c.type === 'multimeter') {
        if (c.mmMode === 'V') g = 1 / METER_V_R;
        else if (c.mmMode === 'mA' && !c.blown) g = 1 / METER_MA_R; // fuse blown -> open
        else if (c.mmMode === '10A') g = 1 / METER_10A_R;
      }
      if (g > 0) stampG(a, b, g);
      elems.push({ c, a, b, g, isSource: false });
    });

    connections.forEach(w => {
      const a = getNode(w.aNode || (w.a.compId + '#' + w.a.idx));
      const b = getNode(w.bNode || (w.b.compId + '#' + w.b.idx));
      stampG(a, b, 1 / WIRE_R);
      elems.push({ w, a, b, g: 1 / WIRE_R, isWire: true });
    });

    const x = solveLinear(A, z);
    const V = i => (i >= 0 && i < size) ? x[i] : 0;
    const result = {
      components: {}, wires: {}, short: false,
      totalCurrent: 0, closed: false, batteryVoltage: 0
    };

    elems.forEach(e => {
      if (e.isSource) {
        const meter = e.c.type === 'multimeter';
        const sv = meter ? (e.sourceV || METER_OHM_V) : e.c.voltage;
        if (e.degenerate) {
          const huge = SHORT_LIMIT * 100;
          const r = { current: huge, voltage: sv, power: huge * sv };
          if (meter) r.reading = 0; // ohmmeter directly shorted -> 0 ohms
          else {
            result.totalCurrent += huge;
            result.batteryVoltage = sv;
            result.short = true;
          }
          result.components[e.c.id] = r;
          return;
        }
        const I = x[N + e.k];
        const vab = V(e.a) - V(e.b); // voltage between the terminals
        const r = { current: I, voltage: vab, power: Math.abs(I * vab) };
        if (meter) setMeterReading(r, e.c.mmMode, I, vab, e.c.blown);
        else {
          result.totalCurrent += Math.abs(I);
          result.batteryVoltage = e.c.voltage;
          if (Math.abs(I) > SHORT_LIMIT) result.short = true;
        }
        result.components[e.c.id] = r;
      } else if (e.isWire) {
        result.wires[e.w.id] = { current: e.g * (V(e.a) - V(e.b)) };
      } else {
        const cur = e.g * (V(e.a) - V(e.b));
        const vol = V(e.a) - V(e.b);
        const r = { current: cur, voltage: vol, power: Math.abs(cur * vol) };
        if (e.c.type === 'multimeter') setMeterReading(r, e.c.mmMode, cur, vol, e.c.blown);
        result.components[e.c.id] = r;
      }
    });

    result.closed = result.totalCurrent > 1e-4;
    return result;
  }

  function emptyResult() {
    return { components: {}, wires: {}, short: false, totalCurrent: 0, closed: false, batteryVoltage: 0 };
  }

  return { solve, WIRE_R, SHORT_LIMIT, METER_V_R, METER_MA_R, METER_10A_R };
})();
