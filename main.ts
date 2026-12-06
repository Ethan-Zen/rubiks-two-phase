// A Rubik's Cube solver for make.fun's rubiks-cube-solver-01 bounty.
//
// One program, ten scrambled cubes, one 60-second wall. The method is Kociemba's
// two-phase search: phase 1 drives the cube into the subgroup G1 (every corner
// twisted right, every edge flipped right, the four slice edges home in the
// middle slice), phase 2 finishes inside G1 with the ten moves that keep it
// there. Every table the search reads - the eight move tables and the four
// pruning tables - is built here at startup from the cube's own geometry; the
// repository ships no data file, so the entry stays small.
//
// Why the stopping rules count nodes and never the clock: a set's ten cubes
// share one wall, the grader runs the program twice and wants identical bytes.
// A search cut off by the clock would answer differently from one run to the
// next; a search cut off by a node count walks the same tree every time.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const MOVES = 18;
const SLICE_HOME = 494; // the slice coordinate of a cube whose slice edges are home
const PH2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U U2 U' R2 F2 D D2 D' L2 B2
const ALL_MOVES = [];
for (let m = 0; m < MOVES; m++) ALL_MOVES.push(m);

// ---------------------------------------------------------------- geometry --
// A sticker is a point on the cube's surface: a position in {-1,0,1}^3 and an
// outward normal. A face turn is a quarter rotation of every sticker on that
// face's layer, so all 54 facelet permutations fall out of the net's geometry
// rather than out of a hand-typed table.
const AXIS = [1, 0, 2, 1, 0, 2]; // U y, R x, F z, D y, L x, B z
const SIGN = [1, 1, 1, -1, -1, -1];
// Each face as you see it from outside: which way its picture's rows and
// columns run. "right" then "down", in cube coordinates.
const RIGHT = [[1, 0, 0], [0, 0, -1], [1, 0, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];
const DOWN = [[0, 0, 1], [0, -1, 0], [0, -1, 0], [0, 0, -1], [0, -1, 0], [0, -1, 0]];

const stickerKey = (p, n) => ((p[0] + 1) * 9 + (p[1] + 1) * 3 + (p[2] + 1)) * 1000
  + (n[0] + 1) * 9 + (n[1] + 1) * 3 + (n[2] + 1);

/** Each facelet's sticker, and the reverse lookup from a sticker to its facelet. */
function net() {
  const pos = [];
  const nor = [];
  const at = new Map();
  for (let f = 0; f < 6; f++) {
    const axis = AXIS[f];
    const side = SIGN[f];
    const normal = [0, 0, 0];
    normal[axis] = side;
    for (let sq = 0; sq < 9; sq++) {
      const row = (sq / 3) | 0;
      const col = sq % 3;
      const p = [0, 0, 0];
      for (let k = 0; k < 3; k++) p[k] = normal[k] + RIGHT[f][k] * (col - 1) + DOWN[f][k] * (row - 1);
      pos.push(p);
      nor.push(normal.slice());
      at.set(stickerKey(p, normal), f * 9 + sq);
    }
  }
  return { pos, nor, at };
}

/** Rotating one vector a quarter turn about a face's axis, clockwise from outside. */
function rotate(v, axis, side) {
  const [x, y, z] = v;
  if (axis === 0) return [x, side * z, -side * y];
  if (axis === 1) return [-side * z, y, side * x];
  return [side * y, -side * x, z];
}

/** The facelet permutation of one clockwise quarter turn of a face: entry d
 *  names the facelet whose sticker ends up in square d. */
function quarterTurn(geometry, face) {
  const axis = AXIS[face];
  const side = SIGN[face];
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    if (geometry.pos[i][axis] !== side) { out[i] = i; continue; }
    const p = rotate(geometry.pos[i], axis, side);
    const n = rotate(geometry.nor[i], axis, side);
    out[geometry.at.get(stickerKey(p, n))] = i;
  }
  return out;
}

// ------------------------------------------------------------- cubie model --
// Corner slots URF UFL ULB UBR DFR DLF DBL DRB and edge slots UR UF UL UB DR DF
// DL DB FR FL BL BR, numbered in that order. A cubie cube is cp/co (which corner
// sits in a slot and its twist) and ep/eo (which edge and its flip).
const CORNER_STICKERS = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_STICKERS = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLORS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLORS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function toCubie(facelets) {
  if (facelets.length !== 54) return null;
  const cp = [], co = [], ep = [], eo = [];
  for (let i = 0; i < 8; i++) {
    const s = CORNER_STICKERS[i];
    let hit = false;
    for (let j = 0; j < 8 && !hit; j++) {
      const t = CORNER_COLORS[j];
      for (let o = 0; o < 3; o++) {
        if (t[o] === facelets[s[0]] && t[(o + 1) % 3] === facelets[s[1]] && t[(o + 2) % 3] === facelets[s[2]]) {
          // the sticker in the slot's first square carries the piece's (3 - o)th colour
          cp.push(j); co.push((3 - o) % 3); hit = true; break;
        }
      }
    }
    if (!hit) return null;
  }
  for (let i = 0; i < 12; i++) {
    const s = EDGE_STICKERS[i];
    let hit = false;
    for (let j = 0; j < 12 && !hit; j++) {
      const t = EDGE_COLORS[j];
      for (let o = 0; o < 2; o++) {
        if (t[o] === facelets[s[0]] && t[(o + 1) % 2] === facelets[s[1]]) {
          ep.push(j); eo.push(o); hit = true; break;
        }
      }
    }
    if (!hit) return null;
  }
  return { cp, co, ep, eo };
}

function toFacelets(cu) {
  const out = new Array(54);
  for (let f = 0; f < 6; f++) out[9 * f + 4] = FACES[f];
  for (let i = 0; i < 8; i++) {
    const c = CORNER_COLORS[cu.cp[i]];
    for (let n = 0; n < 3; n++) out[CORNER_STICKERS[i][(n + cu.co[i]) % 3]] = c[n];
  }
  for (let i = 0; i < 12; i++) {
    const c = EDGE_COLORS[cu.ep[i]];
    for (let n = 0; n < 2; n++) out[EDGE_STICKERS[i][(n + cu.eo[i]) % 2]] = c[n];
  }
  return out.join('');
}

/** The eighteen moves as cubie permutations: painted from the geometry, read back. */
function basicMoves() {
  const geometry = net();
  const quarter = [];
  for (let f = 0; f < 6; f++) quarter.push(quarterTurn(geometry, f));
  const twice = quarter.map((p) => p.map((src) => src)); // filled in below
  const out = [];
  const SOLVED = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
  for (let f = 0; f < 6; f++) {
    let perm = quarter[f];
    for (let power = 0; power < 3; power++) {
      out.push(toCubie(perm.map((src) => SOLVED[src]).join('')));
      perm = perm.map((src) => quarter[f][src]); // compose with one more quarter turn
    }
  }
  void twice;
  return out;
}

const BASIC = basicMoves();

// ------------------------------------------------------------ coordinates --
const BINOM = [];
for (let i = 0; i < 13; i++) {
  BINOM[i] = new Array(13).fill(0);
  BINOM[i][0] = 1;
  for (let j = 1; j <= i; j++) BINOM[i][j] = BINOM[i - 1][j - 1] + BINOM[i - 1][j];
}

const twistOf = (co) => { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; };
const coOf = (t) => {
  const co = new Array(8);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; sum += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
};
const flipOf = (eo) => { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; };
const eoOf = (f) => {
  const eo = new Array(12);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; sum += eo[i]; f >>= 1; }
  eo[11] = (2 - (sum % 2)) % 2;
  return eo;
};

/** The slots that hold the four slice edges, as a combinadic index in 0..494. */
function sliceOf(ep) {
  let idx = 0, taken = 0;
  for (let j = 0; j < 12; j++) if (ep[j] >= 8) { taken++; idx += BINOM[j][taken]; }
  return idx;
}

/** The slots a slice coordinate names: the combinadic's own decode. */
function sliceSlots(idx) {
  const slots = [];
  let left = idx;
  let j = 11;
  for (let rank = 4; rank >= 1; rank--) {
    while (j >= 0 && BINOM[j][rank] > left) j--;
    if (j < 0) return null;
    left -= BINOM[j][rank];
    slots.push(j);
    j--;
  }
  slots.sort((a, b) => a - b);
  return slots;
}

/** Lehmer code of a permutation of n elements, 0 <= index < n!. */
function permOf(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    idx = idx * (n - i) + smaller;
  }
  return idx;
}

function permFrom(idx, n) {
  const digits = new Array(n);
  for (let i = n - 1; i >= 0; i--) { const base = n - i; digits[i] = idx % base; idx = (idx / base) | 0; }
  const pool = new Array(n);
  for (let i = 0; i < n; i++) pool[i] = i;
  const p = new Array(n);
  for (let i = 0; i < n; i++) p[i] = pool.splice(digits[i], 1)[0];
  return p;
}

// ------------------------------------------------------------------ tables --
function moveTable(size, step) {
  const table = new Uint16Array(size * MOVES);
  for (let i = 0; i < size; i++) for (let m = 0; m < MOVES; m++) table[i * MOVES + m] = step(i, m);
  return table;
}

function buildTables() {
  const scratchCo = new Array(8);
  const scratchEo = new Array(12);

  const twistMove = moveTable(2187, (i, m) => {
    const co = coOf(i);
    const mv = BASIC[m];
    let sum = 0;
    for (let to = 0; to < 7; to++) { scratchCo[to] = (co[mv.cp[to]] + mv.co[to]) % 3; sum += scratchCo[to]; }
    scratchCo[7] = (3 - (sum % 3)) % 3;
    return twistOf(scratchCo);
  });

  const flipMove = moveTable(2048, (i, m) => {
    const eo = eoOf(i);
    const mv = BASIC[m];
    let sum = 0;
    for (let to = 0; to < 11; to++) { scratchEo[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2; sum += scratchEo[to]; }
    scratchEo[11] = (2 - (sum % 2)) % 2;
    return flipOf(scratchEo);
  });

  const sliceMove = moveTable(495, (i, m) => {
    const slots = sliceSlots(i);
    const mv = BASIC[m];
    const next = new Array(12);
    const others = [];
    for (let j = 0; j < 12; j++) if (slots.indexOf(j) < 0) others.push(j);
    for (let j = 0; j < 12; j++) next[j] = slots.indexOf(j) >= 0 ? 8 + slots.indexOf(j) : others.indexOf(j);
    const moved = new Array(12);
    for (let to = 0; to < 12; to++) moved[to] = next[mv.ep[to]];
    return sliceOf(moved);
  });

  const cpMove = moveTable(40320, (i, m) => {
    const p = permFrom(i, 8);
    const mv = BASIC[m];
    const next = new Array(8);
    for (let to = 0; to < 8; to++) next[to] = p[mv.cp[to]];
    return permOf(next, 8);
  });

  const epMove = moveTable(40320, (i, m) => {
    const p = permFrom(i, 8);
    const mv = BASIC[m];
    const next = new Array(8);
    for (let to = 0; to < 8; to++) next[to] = p[mv.ep[to]];
    return permOf(next, 8);
  });

  const spMove = moveTable(24, (i, m) => {
    const p = permFrom(i, 4);
    const mv = BASIC[m];
    const next = new Array(4);
    for (let to = 0; to < 4; to++) next[to] = p[mv.ep[to + 8] - 8];
    return permOf(next, 4);
  });

  // A pruning table is a breadth-first walk backwards from a goal; each entry is
  // then a proven lower bound on the moves still owed from that state.
  const walk = (table, sizeA, moveA, sizeB, moveB, goal, moveSet) => {
    const total = sizeA * sizeB;
    table.fill(255);
    table[goal] = 0;
    let frontier = new Int32Array(1);
    frontier[0] = goal;
    let front = 1;
    let depth = 0;
    while (front > 0) {
      depth++;
      const nextFrontier = new Int32Array(total);
      let nextFront = 0;
      for (let k = 0; k < front; k++) {
        const s = frontier[k];
        const a = (s / sizeB) | 0;
        const b = s - a * sizeB;
        for (let t = 0; t < moveSet.length; t++) {
          const m = moveSet[t];
          const ns = moveA[a * MOVES + m] * sizeB + moveB[b * MOVES + m];
          if (table[ns] === 255) { table[ns] = depth; nextFrontier[nextFront++] = ns; }
        }
      }
      for (let k = 0; k < nextFront; k++) frontier[k] = nextFrontier[k];
      if (nextFrontier.length < 0) break;
      frontier = frontier.length >= nextFront ? frontier : nextFrontier;
      front = nextFront;
    }
    return depth;
  };

  const p1a = new Uint8Array(2187 * 495);
  const p1b = new Uint8Array(2048 * 495);
  const p1c = new Uint8Array(2187 * 2048);
  const p2a = new Uint8Array(40320 * 24);
  const p2b = new Uint8Array(40320 * 24);

  walk(p1a, 2187, twistMove, 495, sliceMove, SLICE_HOME, ALL_MOVES);
  walk(p1b, 2048, flipMove, 495, sliceMove, SLICE_HOME, ALL_MOVES);
  walk(p1c, 2187, twistMove, 2048, flipMove, 0, ALL_MOVES);
  walk(p2a, 40320, cpMove, 24, spMove, 0, PH2_MOVES);
  walk(p2b, 40320, epMove, 24, spMove, 0, PH2_MOVES);

  return { twistMove, flipMove, sliceMove, cpMove, epMove, spMove, p1a, p1b, p1c, p2a, p2b };
}

// ------------------------------------------------------------------ search --
const STOP = new Error('node budget spent');

class TwoPhase {
  constructor(T) {
    this.T = T;
    this.path = new Int8Array(40);
    this.best = null;
    this.nodes = 0;
    this.budget = 0;
    this.ep = new Array(12);
    this.lastFace = -1;
  }

  /** The shortest solution found for one cube within the node budget, as moves. */
  solve(cube, budget) {
    const T = this.T;
    const twist = twistOf(cube.co);
    const flip = flipOf(cube.eo);
    const slice = sliceOf(cube.ep);
    const cp = permOf(cube.cp, 8);
    this.startEp = cube.ep.slice();
    this.best = null;
    this.nodes = 0;
    this.budget = budget;
    const h1 = Math.max(T.p1a[twist * 495 + slice], T.p1b[flip * 495 + slice], T.p1c[twist * 2048 + flip]);
    try {
      for (let depth = h1; depth <= 14; depth++) {
        if (this.best && depth + 1 >= this.best.length) break;
        this.ep = cube.ep.slice();
        this.phase1(twist, flip, slice, cp, depth, -1, 0);
      }
    } catch (e) {
      if (e !== STOP) throw e;
    }
    return this.best;
  }

  /** Phase 1: reach G1 in exactly `depth` moves. */
  phase1(twist, flip, slice, cp, depth, lastFace, len) {
    if (++this.nodes > this.budget) throw STOP;
    const T = this.T;
    if (depth === 0) {
      if (twist !== 0 || flip !== 0 || slice !== SLICE_HOME) return;
      this.leaf(cp, lastFace, len);
      return;
    }
    const twistMove = T.twistMove, flipMove = T.flipMove, sliceMove = T.sliceMove, cpMove = T.cpMove;
    for (let k = 0; k < MOVES; k++) {
      const m = ALL_MOVES[k];
      const face = (m / 3) | 0;
      if (face === lastFace) continue;
      if (face === lastFace - 3 || lastFace === face - 3) {
        // two turns of opposite faces commute: keep them in one order only
        if (face < lastFace) continue;
      }
      const t2 = twistMove[twist * MOVES + m];
      const f2 = flipMove[flip * MOVES + m];
      const s2 = sliceMove[slice * MOVES + m];
      if (Math.max(T.p1a[t2 * 495 + s2], T.p1b[f2 * 495 + s2], T.p1c[t2 * 2048 + f2]) > depth - 1) continue;
      this.path[len] = m;
      this.phase1(t2, f2, s2, cpMove[cp * MOVES + m], depth - 1, face, len + 1);
    }
  }

  /** A phase-1 solution: read the cube out of the path, then finish in phase 2. */
  leaf(cp, lastFace, len) {
    const T = this.T;
    const ep = this.startEp.slice();
    for (let k = 0; k < len; k++) {
      const mv = BASIC[this.path[k]];
      const next = new Array(12);
      for (let to = 0; to < 12; to++) next[to] = ep[mv.ep[to]];
      for (let to = 0; to < 12; to++) ep[to] = next[to];
    }
    const epIdx = permOf(ep.slice(0, 8), 8);
    const sp = permOf([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8], 4);
    const h2 = Math.max(T.p2a[cp * 24 + sp], T.p2b[epIdx * 24 + sp]);
    const limit = (this.best ? this.best.length - 1 : 20) - len;
    if (h2 > limit) return;
    for (let d2 = h2; d2 <= limit; d2++) {
      if (this.phase2(cp, epIdx, sp, d2, lastFace, len)) return;
    }
  }

  /** Phase 2: finish inside G1 in exactly `depth` moves. */
  phase2(cp, ep, sp, depth, lastFace, len) {
    if (++this.nodes > this.budget) throw STOP;
    const T = this.T;
    if (depth === 0) {
      if (cp !== 0 || ep !== 0 || sp !== 0) return false;
      this.best = [];
      for (let k = 0; k < len; k++) this.best.push(this.path[k]);
      return true;
    }
    const cpMove = T.cpMove, epMove = T.epMove, spMove = T.spMove;
    for (let k = 0; k < PH2_MOVES.length; k++) {
      const m = PH2_MOVES[k];
      const face = (m / 3) | 0;
      if (face === lastFace) continue;
      if (face === lastFace - 3 || lastFace === face - 3) {
        if (face < lastFace) continue;
      }
      const c2 = cpMove[cp * MOVES + m];
      const e2 = epMove[ep * MOVES + m];
      const s2 = spMove[sp * MOVES + m];
      if (Math.max(T.p2a[c2 * 24 + s2], T.p2b[e2 * 24 + s2]) > depth - 1) continue;
      this.path[len] = m;
      if (this.phase2(c2, e2, s2, depth - 1, face, len + 1)) return true;
    }
    return false;
  }
}

// -------------------------------------------------------------------- main --
const MOVE_TOKENS = [];
for (let f = 0; f < 6; f++) MOVE_TOKENS.push(FACES[f], FACES[f] + '2', FACES[f] + "'");

function main() {
  const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const NODES = Number(process.env.MF_NODES ?? 12000000);
  const started = Date.now();
  const T = buildTables();
  const built = Date.now() - started;
  const solver = new TwoPhase(T);
  const log = [];
  for (const id of readdirSync(IN).sort()) {
    const facelets = readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim();
    const cube = toCubie(facelets);
    if (!cube) throw new Error(id + '/cube.txt names no cube');
    const t = Date.now();
    const moves = solver.solve(cube, NODES);
    const answer = moves === null ? '' : moves.map((m) => MOVE_TOKENS[m]).join(' ');
    mkdirSync(join(OUT, id), { recursive: true });
    writeFileSync(join(OUT, id, 'solution.txt'), answer + '\n');
    log.push(`${id} ${moves === null ? 'none' : moves.length} moves ${Date.now() - t} ms ${solver.nodes} nodes`);
  }
  if (process.env.MF_STATS) {
    process.stderr.write(`tables built in ${built} ms\n${log.join('\n')}\ntotal ${Date.now() - started} ms\n`);
  }
}

// MF_SELFTEST lets the development harness import the model without solving a set.
if (process.env.MF_SELFTEST !== '1') main();

export { toCubie, toFacelets, BASIC, twistOf, flipOf, sliceOf, permOf, permFrom, buildTables, TwoPhase };
