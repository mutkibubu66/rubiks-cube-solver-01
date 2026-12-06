// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
//
// A from-scratch implementation of Kociemba's two-phase algorithm, written in
// this session for this competition. Phase 1 drives the cube into the subgroup
// G1 (all corners and edges oriented, middle-slice edges in the middle slice)
// with an IDA* search over the twist / flip / slice coordinates, guided by
// BFS pruning tables. Phase 2 finishes inside G1 with an IDA* search over the
// corner permutation, UD-edge permutation and middle-edge permutation,
// guided by their own BFS pruning tables. Several phase-1 prefixes are tried
// and the shortest total solution wins.
//
// Interface (per the kit brief): the program runs as `node main.ts`, reads
// /input/<id>/cube.txt (a 54-letter facelet string, Kociemba order U R F D L B)
// for each of the 10 instances, and writes /output/<id>/solution.txt holding
// space-separated moves (U, U2, U', ...). It uses only Node built-ins, reads
// no clock and no environment value as a source of variation: every search is
// cut off by a fixed node budget, so two runs produce byte-identical output.
//
// The cubie model below (corner/edge numbering, facelet layout, the six face
// turns) is the cube notation the kit publishes; the search, the coordinates,
// the pruning tables and the driver are original work for this entry.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------- notation

export const FACES = 'URFDLB';
// A move is face * 3 + power: 0 = clockwise quarter, 1 = half, 2 = counter.
export const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) MOVE_NAMES.push(FACES[f] + ['', '2', "'"][p]);
}

// Corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edges:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL, 10 BL, 11 BR.
// A cube state is { cp, co, ep, eo }: cp[i] is the cubie at corner position i,
// co[i] its twist, ep[i] the cubie at edge position i, eo[i] its flip.
// A turn is a transform M; applying it to a state C gives
//   cp'[to] = cp[M.cp[to]],  co'[to] = (co[M.cp[to]] + M.co[to]) % 3
//   ep'[to] = ep[M.ep[to]],  eo'[to] = (eo[M.ep[to]] + M.eo[to]) % 2
// so "apply A then B" composes as (A o B).cp[to] = A.cp[B.cp[to]], etc.
// The six clockwise quarter turns (looking at the face from outside):
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], // U
  [2, 0, 0, 1, 1, 0, 0, 2], // R
  [1, 2, 0, 0, 2, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 1, 2, 0, 0, 2, 1, 0], // L
  [0, 0, 1, 2, 0, 0, 2, 1], // B
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // U
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // R
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // L
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1], // B
];

function composeMove(a, b) {
  // The transform "apply a, then b".
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    cp[to] = a.cp[b.cp[to]];
    co[to] = (a.co[b.cp[to]] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = a.ep[b.ep[to]];
    eo[to] = (a.eo[b.ep[to]] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// The 18 moves (face * 3 + power) as cubie transforms.
const MOVE_CP = [];
const MOVE_CO = [];
const MOVE_EP = [];
const MOVE_EO = [];
for (let f = 0; f < 6; f++) {
  const base = { cp: BASIC_CP[f], co: BASIC_CO[f], ep: BASIC_EP[f], eo: BASIC_EO[f] };
  const half = composeMove(base, base);
  const inv = composeMove(half, base);
  MOVE_CP.push(base.cp, half.cp, inv.cp);
  MOVE_CO.push(base.co, half.co, inv.co);
  MOVE_EP.push(base.ep, half.ep, inv.ep);
  MOVE_EO.push(base.eo, half.eo, inv.eo);
}

// Facelet indices (0-based) of each cubie position, in Kociemba's net order:
// faces U, R, F, D, L, B, nine facelets each, row by row as seen from outside.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function solvedState() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

export function isSolvedState(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// Apply one move number to a state, returning a new state.
export function applyMove(s, m) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const mcp = MOVE_CP[m];
  const mco = MOVE_CO[m];
  const mep = MOVE_EP[m];
  const meo = MOVE_EO[m];
  for (let to = 0; to < 8; to++) {
    cp[to] = s.cp[mcp[to]];
    co[to] = (s.co[mcp[to]] + mco[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    ep[to] = s.ep[mep[to]];
    eo[to] = (s.eo[mep[to]] + meo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

export function applyMoves(s, moves) {
  let cur = s;
  for (const m of moves) cur = applyMove(cur, m);
  return cur;
}

export function toFacelets(s) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + s.co[i]) % 3]] = CORNER_COLOR[s.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + s.eo[i]) % 2]] = EDGE_COLOR[s.ep[i]][n];
    }
  }
  return out.join('');
}

// Parse a 54-letter facelet string into a cubie state, or null if it names
// no reachable cube.
export function fromFacelets(str) {
  if (typeof str !== 'string' || !/^[URFDLB]{54}$/.test(str)) return null;
  for (let i = 0; i < 6; i++) if (str[9 * i + 4] !== FACES[i]) return null;
  const s = solvedState();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = -1;
    for (let o = 0; o < 3; o++) {
      const ch = str[CORNER_FACELET[i][o]];
      if (ch === 'U' || ch === 'D') { ori = o; break; }
    }
    if (ori < 0) return null;
    const key =
      str[CORNER_FACELET[i][ori]] +
      str[CORNER_FACELET[i][(ori + 1) % 3]] +
      str[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(key);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    s.cp[i] = j;
    s.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = str[EDGE_FACELET[i][0]];
    const b = str[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    s.ep[i] = j;
    s.eo[i] = o;
  }
  if (toFacelets(s) !== str) return null;
  return s;
}

// ------------------------------------------------------------- coordinates

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const POW2 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024];

function binom(n, k) {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// Permutation <-> factorial-number-system index.
function permToIndex(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}

function indexToPerm(idx, n) {
  const p = new Array(n);
  const used = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (idx / f) | 0;
    idx -= d * f;
    let seen = -1;
    for (let v = 0; v < n; v++) {
      if (!used[v]) {
        seen++;
        if (seen === d) {
          p[i] = v;
          used[v] = true;
          break;
        }
      }
    }
  }
  return p;
}

// Twist: corner orientation as a base-3 number of the first seven corners.
function twistOf(s) {
  let t = 0;
  for (let i = 0; i < 7; i++) t += s.co[i] * POW3[6 - i];
  return t;
}

function twistToCo(t) {
  const co = new Array(8);
  let x = t;
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = x % 3;
    sum += co[i];
    x = (x / 3) | 0;
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

// Flip: edge orientation as a base-2 number of the first eleven edges.
function flipOf(s) {
  let f = 0;
  for (let i = 0; i < 11; i++) f += s.eo[i] * POW2[10 - i];
  return f;
}

function flipToEo(f) {
  const eo = new Array(12);
  let x = f;
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = x % 2;
    sum += eo[i];
    x = (x / 2) | 0;
  }
  eo[11] = sum % 2;
  return eo;
}

// Slice: which four of the twelve edge positions hold a middle-slice edge
// (FR, FL, BL, BR, i.e. cubies 8..11), as a combination index 0..494.
function sliceOf(s) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) pos.push(i);
  return binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4);
}

function sliceToMask(s) {
  let idx = s;
  let mask = 0;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (binom(p + 1, k) <= idx) p++;
    mask |= 1 << p;
    idx -= binom(p, k);
  }
  return mask;
}

function maskToSlice(mask) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (mask & (1 << i)) pos.push(i);
  return binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4);
}

// The slice index of the solved cube: the middle edges sit at positions
// 8, 9, 10, 11, so the solved index is C(8,1)+C(9,2)+C(10,3)+C(11,4) = 494,
// not 0. Phase 1 ends when the slice coordinate equals this.
const SLICE_SOLVED = binom(8, 1) + binom(9, 2) + binom(10, 3) + binom(11, 4);

// Phase-2 coordinates: corner permutation, permutation of the eight UD edges
// over their positions, permutation of the four middle edges over theirs.
function cpOf(s) {
  return permToIndex(s.cp);
}

function ep8Of(s) {
  return permToIndex(s.ep.slice(0, 8));
}

function mpOf(s) {
  return permToIndex([s.ep[8] - 8, s.ep[9] - 8, s.ep[10] - 8, s.ep[11] - 8]);
}

// ------------------------------------------------------------ move tables

// The ten moves that stay inside G1 (U, D quarter/half/counter + R2, L2, F2, B2).
const G1_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let TW_MOVE; // [18 * 2187] twist after a move
let FL_MOVE; // [18 * 2048] flip after a move
let SL_MOVE; // [18 * 495]  slice after a move
let CP_MOVE; // [10 * 40320] corner permutation after a G1 move
let EP_MOVE; // [10 * 40320] UD-edge permutation after a G1 move
let MP_MOVE; // [10 * 24]    middle-edge permutation after a G1 move

let TW_PRUN; // [2187]  BFS distance to solved twist
let FL_PRUN; // [2048]  BFS distance to solved flip
let SL_PRUN; // [495]   BFS distance to solved slice
let CP_PRUN; // [40320] BFS distance to solved corner permutation (G1 moves)
let EP_PRUN; // [40320] BFS distance to solved UD-edge permutation (G1 moves)
let MP_PRUN; // [24]    BFS distance to solved middle-edge permutation (G1 moves)
// Combined phase-2 tables: exact distance to solve two coordinates at once,
// ignoring the third. Index = coord * 24 + mp. Each is a much tighter lower
// bound on the true phase-2 distance than the max of the single tables, so
// phase-2 search explores far fewer nodes per prefix.
let CPM_PRUN; // [40320 * 24] corner permutation + middle edges
let EPM_PRUN; // [40320 * 24] UD-edge permutation + middle edges

let tablesReady = false;

function buildMoveTables() {
  TW_MOVE = new Int16Array(18 * 2187);
  for (let m = 0; m < 18; m++) {
    const cp = MOVE_CP[m];
    const co = MOVE_CO[m];
    for (let t = 0; t < 2187; t++) {
      const old = twistToCo(t);
      let nt = 0;
      for (let to = 0; to < 7; to++) {
        nt += ((old[cp[to]] + co[to]) % 3) * POW3[6 - to];
      }
      TW_MOVE[m * 2187 + t] = nt;
    }
  }
  FL_MOVE = new Int16Array(18 * 2048);
  for (let m = 0; m < 18; m++) {
    const ep = MOVE_EP[m];
    const eo = MOVE_EO[m];
    for (let f = 0; f < 2048; f++) {
      const old = flipToEo(f);
      let nf = 0;
      for (let to = 0; to < 11; to++) {
        nf += ((old[ep[to]] + eo[to]) % 2) * POW2[10 - to];
      }
      FL_MOVE[m * 2048 + f] = nf;
    }
  }
  SL_MOVE = new Int16Array(18 * 495);
  for (let m = 0; m < 18; m++) {
    const ep = MOVE_EP[m];
    for (let s = 0; s < 495; s++) {
      const mask = sliceToMask(s);
      let nmask = 0;
      for (let to = 0; to < 12; to++) {
        if (mask & (1 << ep[to])) nmask |= 1 << to;
      }
      SL_MOVE[m * 495 + s] = maskToSlice(nmask);
    }
  }
  CP_MOVE = new Int32Array(10 * 40320);
  EP_MOVE = new Int32Array(10 * 40320);
  MP_MOVE = new Int16Array(10 * 24);
  for (let g = 0; g < 10; g++) {
    const m = G1_MOVES[g];
    const cp = MOVE_CP[m];
    const ep = MOVE_EP[m];
    for (let p = 0; p < 40320; p++) {
      const oldCp = indexToPerm(p, 8);
      const ncp = new Array(8);
      for (let to = 0; to < 8; to++) ncp[to] = oldCp[cp[to]];
      CP_MOVE[g * 40320 + p] = permToIndex(ncp);
      const oldEp = indexToPerm(p, 8);
      const nep = new Array(8);
      for (let to = 0; to < 8; to++) nep[to] = oldEp[ep[to]];
      EP_MOVE[g * 40320 + p] = permToIndex(nep);
    }
    for (let p = 0; p < 24; p++) {
      const oldMp = indexToPerm(p, 4);
      const nmp = new Array(4);
      for (let i = 0; i < 4; i++) nmp[i] = oldMp[ep[8 + i] - 8];
      MP_MOVE[g * 24 + p] = permToIndex(nmp);
    }
  }
}

// Breadth-first distances from the solved coordinate. `moveTable` is laid
// out as [move * size + state]; `moves` is its move count; `start` is the
// solved coordinate (0 for every coordinate but slice, whose solved index
// is SLICE_SOLVED).
function buildPruningTable(size, moveTable, moves, start = 0) {
  const dist = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur] + 1;
    for (let m = 0; m < moves; m++) {
      const ns = moveTable[m * size + cur];
      if (dist[ns] < 0) {
        dist[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return dist;
}

// Breadth-first distances over a product of two coordinates: states are
// indexed coord * otherSize + other, moves act on both coordinates at once.
function buildCombinedPruningTable(coordSize, coordMove, otherSize, otherMove) {
  const size = coordSize * otherSize;
  const dist = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  dist[0] = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const coord = (cur / otherSize) | 0;
    const other = cur % otherSize;
    const d = dist[cur] + 1;
    for (let g = 0; g < 10; g++) {
      const ns =
        coordMove[g * coordSize + coord] * otherSize + otherMove[g * otherSize + other];
      if (dist[ns] < 0) {
        dist[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return dist;
}

function initTables() {
  if (tablesReady) return;
  buildMoveTables();
  TW_PRUN = buildPruningTable(2187, TW_MOVE, 18);
  FL_PRUN = buildPruningTable(2048, FL_MOVE, 18);
  SL_PRUN = buildPruningTable(495, SL_MOVE, 18, SLICE_SOLVED);
  CP_PRUN = buildPruningTable(40320, CP_MOVE, 10);
  EP_PRUN = buildPruningTable(40320, EP_MOVE, 10);
  MP_PRUN = buildPruningTable(24, MP_MOVE, 10);
  CPM_PRUN = buildCombinedPruningTable(40320, CP_MOVE, 24, MP_MOVE);
  EPM_PRUN = buildCombinedPruningTable(40320, EP_MOVE, 24, MP_MOVE);
  tablesReady = true;
}

// ----------------------------------------------------------------- search

// Search state shared by the two depth-first searches. The node budget is a
// fixed count, never the clock, so the output is identical on every run.
let nodes = 0;
let nodeLimit = 2500000;
let abortSearch = false;
const path1 = new Int8Array(24);
const path2 = new Int8Array(24);

function opposite(a, b) {
  return (a + 3) % 6 === b;
}

function countNode() {
  nodes++;
  if ((nodes & 4095) === 0 && nodes > nodeLimit) {
    abortSearch = true;
    return false;
  }
  return true;
}

// Phase-1 IDA* step: exact-depth search for (twist, flip, slice) =
// (0, 0, SLICE_SOLVED).
// onFound is called with the solution in path1[0..maxDepth); it returns false
// to stop the whole search, true to keep enumerating. Returns false when the
// search must stop (budget spent or onFound said stop), true otherwise.
function dfs1(tw, fl, sl, depth, maxDepth, prevFace, onFound) {
  if (abortSearch) return false;
  if (!countNode()) return false;
  if (depth === maxDepth) {
    if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) return onFound();
    return true;
  }
  const h = Math.max(TW_PRUN[tw], FL_PRUN[fl], SL_PRUN[sl]);
  if (depth + h > maxDepth) return true;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && opposite(f, prevFace) && f < prevFace) continue;
    path1[depth] = m;
    const ok = dfs1(
      TW_MOVE[m * 2187 + tw],
      FL_MOVE[m * 2048 + fl],
      SL_MOVE[m * 495 + sl],
      depth + 1,
      maxDepth,
      f,
      onFound,
    );
    if (!ok) return false;
  }
  return true;
}

// Phase-2 search state: the node count when the current prefix's search
// began, a flag that gives up on a hopeless prefix, and the per-prefix node
// cap (set per attempt). One bad prefix must not eat the whole budget:
// phase 2 for a prefix whose heuristic is far under its true distance can
// cost millions of nodes, while the next prefix may solve cheaply.
let prefixStart = 0;
let prefixAbort = false;
let prefixNodeCap = 500000;

// Phase-2 IDA* step: exact-depth search for (cp, ep8, mp) = (0, 0, 0) using
// only the ten G1 moves. onFound is called with the solution in
// path2[0..maxDepth); it returns false to stop the whole search, true to
// keep enumerating. Returns false when the search must stop (budget spent,
// prefix cap spent, or onFound said stop), true otherwise.
function dfs2(cp, ep8, mp, depth, maxDepth, prevFace, onFound) {
  if (abortSearch || prefixAbort) return false;
  if (!countNode()) return false;
  if (nodes - prefixStart > prefixNodeCap) {
    prefixAbort = true;
    return false;
  }
  if (depth === maxDepth) {
    if (cp === 0 && ep8 === 0 && mp === 0) return onFound();
    return true;
  }
  const h = Math.max(CPM_PRUN[cp * 24 + mp], EPM_PRUN[ep8 * 24 + mp]);
  if (depth + h > maxDepth) return true;
  for (let g = 0; g < 10; g++) {
    const m = G1_MOVES[g];
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 0 && opposite(f, prevFace) && f < prevFace) continue;
    path2[depth] = m;
    const ok = dfs2(
      CP_MOVE[g * 40320 + cp],
      EP_MOVE[g * 40320 + ep8],
      MP_MOVE[g * 24 + mp],
      depth + 1,
      maxDepth,
      f,
      onFound,
    );
    if (!ok) return false;
  }
  return true;
}

// One attempt at a cube with a fixed node budget, trying up to p1Limit
// phase-1 prefixes per phase-1 depth. Returns the best move list found, or
// null when the budget ran out before any full solution.
function attemptSolve(cube, limit, p1Limit) {
  nodes = 0;
  nodeLimit = limit;
  abortSearch = false;
  const tw0 = twistOf(cube);
  const fl0 = flipOf(cube);
  const sl0 = sliceOf(cube);
  const h1 = Math.max(TW_PRUN[tw0], FL_PRUN[fl0], SL_PRUN[sl0]);
  let best = null;
  let bestLen = 99;
  for (let d1 = h1; d1 <= 12 && d1 < bestLen && !abortSearch; d1++) {
    let foundCount = 0;
    dfs1(tw0, fl0, sl0, 0, d1, -1, () => {
      if (abortSearch) return false;
      foundCount++;
      // Complete this phase-1 prefix inside G1.
      const prefix = Array.from(path1.slice(0, d1));
      const mid = applyMoves(cube, prefix);
      const cp0 = cpOf(mid);
      const ep0 = ep8Of(mid);
      const mp0 = mpOf(mid);
      const h2 = Math.max(CPM_PRUN[cp0 * 24 + mp0], EPM_PRUN[ep0 * 24 + mp0]);
      const lastFace = d1 > 0 ? (prefix[d1 - 1] / 3) | 0 : -1;
      // Before any solution exists, accept any phase-2 finish within 18
      // moves; once one exists, only a strictly shorter total counts.
      const maxD2 = best === null ? 18 : Math.min(bestLen - 1 - d1, 18);
      if (h2 <= maxD2) {
        prefixStart = nodes;
        prefixAbort = false;
        // While no solution exists yet, let one prefix search deep so a
        // solution is (near-)always found; once one exists, keep each
        // prefix cheap so many get tried for a shorter total.
        prefixNodeCap = best === null ? 3000000 : 500000;
        for (let d2 = h2; d2 <= maxD2 && !abortSearch && !prefixAbort; d2++) {
          const done = !dfs2(cp0, ep0, mp0, 0, d2, lastFace, () => {
            const sol = prefix.concat(Array.from(path2.slice(0, d2)));
            if (sol.length < bestLen) {
              best = sol;
              bestLen = sol.length;
            }
            return false; // first solution at this depth is the shortest here
          });
          if (done) break; // found one, or a budget ran out
        }
      }
      // No later prefix or deeper phase-1 depth can beat a solution of
      // length d1 or less: every total is at least its phase-1 depth, and
      // phase-1 depth only grows from here.
      if (bestLen <= d1) return false;
      return foundCount < p1Limit;
    });
  }
  return best;
}

export function solveCube(facelets) {
  const cube = fromFacelets(facelets);
  if (cube === null) throw new Error('cube.txt names no cube');
  if (isSolvedState(cube)) return [];
  initTables();
  // First attempt: several phase-1 prefixes per depth, each phase-2 capped
  // so one bad prefix cannot eat the budget. Fallback: one prefix, phase 2
  // uncapped, so a valid solution is (near-)always found.
  prefixNodeCap = 3000000;
  let best = attemptSolve(cube, 25000000, 40);
  if (best === null) {
    prefixNodeCap = 25000000;
    best = attemptSolve(cube, 25000000, 1);
  }
  return best === null ? [] : best;
}

// ------------------------------------------------------------------ driver

function main() {
  initTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let moves = [];
    try {
      const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
      moves = solveCube(s);
    } catch {
      moves = [];
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
  }
}

const isMain = (() => {
  try {
    return !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
  } catch {
    return false;
  }
})();
if (isMain) main();
