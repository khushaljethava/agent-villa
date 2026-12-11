// NEXUS office — isometric cutaway (anidoodle `isometric` hand): flat vector planes on a true 2:1 grid,
// three tones per material (top lightest, +y face middle, +x face darkest), crisp edges, no contour, no gradients.
// The 60×32 logic grid (rooms, seats, A*) is unchanged; only projection + drawing are new.
export const W = 60, H = 32;
const U = 20, ZK = 1.2247 * U;            // U = half tile width; ZK = one unit of height in px
const OX = H * U + 40, OY = 150;
const CW = (W + H) * U + 80, CH = OY + (W + H) * U / 2 + 70;
const P = (x, y, z = 0) => [OX + (x - y) * U, OY + (x + y) * U / 2 - z * ZK];
const col = h => Phaser.Display.Color.HexStringToColor(h).color;
const shade = (h, f) => { const c = Phaser.Display.Color.HexStringToColor(h); return Phaser.Display.Color.GetColor(Math.min(255, c.red * f), Math.min(255, c.green * f), Math.min(255, c.blue * f)); };

const MAT = {
  plaster: { top: 0xc9bba0, left: 0xa99b82, right: 0x8b806e },
  cut: { top: 0x4d3b35, left: 0x3f302b, right: 0x332723 },
  wood: { top: 0xb08660, left: 0x8c6644, right: 0x715236 },
  darkwood: { top: 0x6a4f3e, left: 0x533d31, right: 0x422f27 },
  steel: { top: 0x5d5f6b, left: 0x474955, right: 0x373843 },
  rack: { top: 0x2f3647, left: 0x232937, right: 0x1a1f2b },
  pot: { top: 0xdb8e60, left: 0xba7049, right: 0x985a3a },
  leaf: { top: 0x7cc68a, left: 0x56a568, right: 0x3f8452 },
  leaf2: { top: 0x9bd8a4, left: 0x6fbb7f, right: 0x529a63 },
  sofa: { top: 0x8a9fd0, left: 0x6f84b6, right: 0x596c99 },
  counter: { top: 0xe9e3d8, left: 0x8d6a4f, right: 0x73553f },
  board: { top: 0xf8fafc, left: 0xf1f5f9, right: 0xcbd5e1 },
  cup: { top: 0xffffff, left: 0xe5e7eb, right: 0xd1d5db },
  slabL: 0x2a3247, slabR: 0x222839,
};
export const ROOMS = [
  { key: 'ceo', name: 'CEO', x: 1, y: 1, w: 9, h: 12, floor: '#9a7350', mat: 'plank' },
  { key: 'exec', name: 'CTO · COO', x: 10, y: 1, w: 11, h: 12, floor: '#8a7158', mat: 'plank' },
  { key: 'conf', name: 'Conference', x: 21, y: 1, w: 16, h: 12, floor: '#7a6a8c', mat: 'carpet' },
  { key: 'product', name: 'Product & Design', x: 37, y: 1, w: 11, h: 12, floor: '#6f8f80', mat: 'carpet' },
  { key: 'cafe', name: 'Café', x: 48, y: 1, w: 11, h: 12, floor: '#b8a88a', mat: 'tile' },
  { key: 'eng', name: 'Engineering', x: 1, y: 18, w: 14, h: 13, floor: '#64789a', mat: 'carpet' },
  { key: 'qa', name: 'QA Lab', x: 15, y: 18, w: 14, h: 13, floor: '#7b6c98', mat: 'carpet' },
  { key: 'devops', name: 'DevOps', x: 29, y: 18, w: 11, h: 13, floor: '#5d8584', mat: 'carpet' },
  { key: 'growth', name: 'Growth & Sales', x: 40, y: 18, w: 10, h: 13, floor: '#a07468', mat: 'carpet' },
  { key: 'reception', name: 'Reception', x: 50, y: 18, w: 9, h: 13, floor: '#8a7f9e', mat: 'plank' },
];
export const SEATS = {
  ceo: [[5, 6]], exec: [[13, 6], [17, 6]], product: [[39, 6], [42, 6], [45, 6]],
  eng: [[3, 23], [6, 23], [9, 23], [12, 23]], qa: [[17, 23], [20, 23], [23, 23], [26, 23]],
  devops: [[31, 23], [34, 23], [37, 23]], growth: [[42, 23], [45, 23], [47, 23]],
};
export const CONF_SEATS = [[23, 6], [25, 4], [27, 4], [29, 4], [31, 4], [34, 6], [25, 8], [27, 8], [29, 8], [31, 8]];
export const FOUNDER = [54, 24];
const STATE_COLOR = { idle: 0x94a3b8, thinking: 0xfacc15, working: 0x22d3ee, talking: 0x4ade80, meeting: 0xa78bfa, blocked: 0xef4444, done: 0x4ade80, walking: 0xcbd5e1 };
const D = (x, y) => (x + y) * 10;                         // painter depth of a tile's diagonal
const FONT = '"Roboto Flex", Roboto, ui-sans-serif, system-ui, sans-serif'; // same face the page loads
// ponytail: read once at load; a live OS toggle needs a reload.
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
const CLICK_SLOP = 6; // px a pointer may move between down and up and still count as a click (not a pan)

export function createOffice(parent, roster, { onSelect, onRoom, onState = () => {} }) {
  return new Promise(resolveApi => {
    new Phaser.Game({
      type: Phaser.AUTO, parent, width: CW, height: CH, backgroundColor: '#1b2030', antialias: true,
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      scene: { create() { resolveApi(build(this, roster, onSelect, onRoom, onState)); }, update(t) { this.tick?.(t); } },
    });
  });
}

function build(scene, roster, onSelect, onRoom, onState) {
  // ---------- logic grid (unchanged rules) ----------
  const grid = Array.from({ length: H }, () => Array(W).fill(0));
  for (let x = 0; x < W; x++) grid[0][x] = grid[H - 1][x] = 1;
  for (let y = 0; y < H; y++) grid[y][0] = grid[y][W - 1] = 1;
  for (const r of ROOMS) {
    for (let x = r.x; x < r.x + r.w; x++) grid[r.y][x] = grid[r.y + r.h - 1][x] = 1;
    for (let y = r.y; y < r.y + r.h; y++) grid[y][r.x] = grid[y][r.x + r.w - 1] = 1;
    const cx = r.x + Math.floor(r.w / 2), dy = r.y < 15 ? r.y + r.h - 1 : r.y;
    grid[dy][cx - 1] = grid[dy][cx] = 0; r.door = [cx - 1, dy];
  }
  const block = (x, y) => (grid[y][x] = 2);
  const roomAt = (x, y) => ROOMS.find(r => x > r.x && x < r.x + r.w - 1 && y > r.y && y < r.y + r.h - 1);

  // ---------- drawing primitives (planes only) ----------
  const poly = (g, pts, c, a = 1) => { g.fillStyle(c, a); g.fillPoints(pts.map(([x, y]) => ({ x, y })), true); };
  const box = (g, x0, y0, z0, x1, y1, z1, m) => {
    poly(g, [P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)], m.left);
    poly(g, [P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1)], m.right);
    poly(g, [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)], m.top);
  };
  const faceY = (g, y, x0, x1, z0, z1, c, a) => poly(g, [P(x0, y, z0), P(x1, y, z0), P(x1, y, z1), P(x0, y, z1)], c, a);
  const faceX = (g, x, y0, y1, z0, z1, c, a) => poly(g, [P(x, y0, z0), P(x, y1, z0), P(x, y1, z1), P(x, y0, z1)], c, a);
  const top = (g, x0, y0, x1, y1, z, c, a) => poly(g, [P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z)], c, a);

  // static scene: one Graphics per diagonal so characters sort between them
  const layers = {};
  const put = (x, y, fn) => fn(layers[x + y] ??= scene.add.graphics().setDepth(D(x, y)));

  // ---------- slab + floor ----------
  const floor = scene.add.graphics().setDepth(-100);
  poly(floor, [P(0.8, H + 0.8, -1.6), P(W + 0.8, H + 0.8, -1.6), P(W + 0.8, 0.8, -1.6), P(W + 1.6, 0.8, -1.6), P(W + 1.6, H + 1.6, -1.6), P(0.8, H + 1.6, -1.6)], 0x05070f, 0.55);
  poly(floor, [P(0, H, -0.7), P(W, H, -0.7), P(W, H, 0), P(0, H, 0)], MAT.slabL);
  poly(floor, [P(W, 0, -0.7), P(W, H, -0.7), P(W, H, 0), P(W, 0, 0)], MAT.slabR);
  // the iso grid ruled across the ground, under the building (plate step 0)
  const grid0 = scene.add.graphics().setDepth(-200); grid0.lineStyle(1, 0x333d57, 0.55);
  for (let k = -12; k <= W + 12; k += 2) { const [a, b] = [P(k, -12, -0.7), P(k, H + 12, -0.7)]; grid0.lineBetween(a[0], a[1], b[0], b[1]); }
  for (let k = -12; k <= H + 12; k += 2) { const [a, b] = [P(-12, k, -0.7), P(W + 12, k, -0.7)]; grid0.lineBetween(a[0], a[1], b[0], b[1]); }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const r = roomAt(x, y);
    const base = r ? (r.mat === 'tile' ? shade(r.floor, (x + y) % 2 ? 1 : 0.9) : col(r.floor)) : ((x + y) % 2 ? 0x8f8678 : 0x968c7e);
    top(floor, x, y, x + 1, y + 1, 0, base);
  }
  // details: plank lines, carpet speckle, stone joints (hairlines, low alpha: tone meets tone)
  for (const r of ROOMS) {
    if (r.mat === 'plank') { floor.lineStyle(1, 0x000000, 0.12); for (let x = r.x + 1; x < r.x + r.w - 1; x += 0.5) { const [a, b] = [P(x, r.y + 1), P(x, r.y + r.h - 1)]; floor.lineBetween(a[0], a[1], b[0], b[1]); }
      floor.lineStyle(1, 0x000000, 0.08); for (let x = r.x + 1; x < r.x + r.w - 1; x += 0.5) { const y0 = r.y + 1 + ((x * 7) % 3); for (let y = y0; y < r.y + r.h - 1; y += 3) { const [a, b] = [P(x, y), P(x + 0.5, y)]; floor.lineBetween(a[0], a[1], b[0], b[1]); } } }
    if (r.mat === 'carpet') for (let i = 0; i < r.w * r.h * 0.6; i++) { const x = r.x + 1 + ((i * 7.31) % (r.w - 2)), y = r.y + 1 + ((i * 3.97) % (r.h - 2)); top(floor, x, y, x + 0.08, y + 0.08, 0.001, 0xffffff, 0.07); }
  }
  floor.lineStyle(1, 0x000000, 0.12);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) if (!roomAt(x, y) && grid[y][x] === 0) {
    const [a, b, c] = [P(x, y), P(x + 1, y), P(x, y + 1)]; floor.lineBetween(a[0], a[1], b[0], b[1]); floor.lineBetween(a[0], a[1], c[0], c[1]);
  }
  top(floor, 2.4, 8.2, 8.6, 11.6, 0.01, 0x7a3a33); top(floor, 2.8, 8.6, 8.2, 11.2, 0.012, 0x94493f);
  top(floor, 51.5, 25.5, 57.5, 29.5, 0.01, 0x4f4478); top(floor, 52, 26, 57, 29, 0.012, 0x605390);
  top(floor, 22.6, 3.4, 35.4, 9.6, 0.01, 0x665879);

  // ---------- walls: tall plaster shell at the back, glass partitions inside ----------
  const windows = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (grid[y][x] !== 1) continue;
    if (x === W - 1 || y === H - 1) { put(x, y, g => box(g, x, y, 0, x + 1, y + 1, 0.2, MAT.cut)); continue; }
    if (x === 0 || y === 0) {
      put(x, y, g => {
        box(g, x, y, 0, x + 1, y + 1, 3.2, MAT.plaster); box(g, x, y, 3.2, x + 1, y + 1, 3.3, MAT.cut);
        if (y === 0 && x > 0) faceY(g, 1.001, x, x + 1, 0, 0.22, MAT.darkwood.left);
        if (x === 0 && y > 0) faceX(g, 1.001, y, y + 1, 0, 0.22, MAT.darkwood.right);
      });
      if ((y === 0 && x % 3 === 1 && x > 1 && Math.abs(x - 29) > 2) || (x === 0 && y % 3 === 1 && y > 1)) windows.push({ x, y });
      continue;
    }
    const w = (a, b) => grid[b]?.[a] === 1;
    const x0 = w(x - 1, y) ? x : x + 0.25, x1 = w(x + 1, y) ? x + 1 : x + 0.75, y0 = w(x, y - 1) ? y : y + 0.25, y1 = w(x, y + 1) ? y + 1 : y + 0.75;
    put(x, y, g => { box(g, x0, y0, 0, x1, y1, 0.9, MAT.plaster); box(g, x0, y0, 0.9, x1, y1, 0.96, MAT.cut); });
  }
  const winG = windows.map(({ x, y }) => ({ x, y, g: scene.add.graphics().setDepth(D(x, y) + 1) }));
  const clockG = scene.add.graphics().setDepth(D(29, 0) + 2);

  // ---------- furniture ----------
  const screens = {};
  const desk = (seat, id) => {
    const [dx, dy] = [seat[0], seat[1] - 1]; block(dx, dy);
    put(dx, dy, g => {
      box(g, dx + 0.08, dy + 0.15, 0, dx + 0.18, dy + 0.85, 0.62, MAT.steel);
      box(g, dx + 0.82, dy + 0.15, 0, dx + 0.92, dy + 0.85, 0.62, MAT.steel);
      box(g, dx - 0.05, dy + 0.05, 0.62, dx + 1.05, dy + 0.95, 0.7, MAT.wood);
      box(g, dx + 0.45, dy + 0.3, 0.7, dx + 0.55, dy + 0.38, 0.85, MAT.steel);
      box(g, dx + 0.12, dy + 0.22, 0.82, dx + 0.88, dy + 0.32, 1.32, MAT.steel);
      faceY(g, dy + 0.321, dx + 0.17, dx + 0.83, 0.86, 1.28, 0x1e2a44);
      box(g, dx + 0.25, dy + 0.55, 0.7, dx + 0.75, dy + 0.75, 0.73, MAT.cup);
      box(g, dx + 0.82, dy + 0.6, 0.7, dx + 0.92, dy + 0.7, 0.82, MAT.pot);
    });
    const glow = scene.add.graphics().setDepth(D(dx, dy) + 3).setAlpha(0.3);
    faceY(glow, dy + 0.322, dx + 0.17, dx + 0.83, 0.86, 1.28, 0x7dd3fc);
    for (let i = 0; i < 4; i++) faceY(glow, dy + 0.323, dx + 0.24, dx + 0.39 + ((i * 37) % 30) / 100, 1.2 - i * 0.08, 1.23 - i * 0.08, 0x0c4a6e);
    top(glow, dx, dy + 0.4, dx + 1, dy + 0.95, 0.701, 0x7dd3fc, 0.25);
    screens[id] = glow;
  };
  const plant = (x, y, tall) => {
    block(x, y);
    put(x, y, g => {
      box(g, x + 0.28, y + 0.28, 0, x + 0.72, y + 0.72, 0.42, MAT.pot);
      box(g, x + 0.18, y + 0.18, 0.42, x + 0.82, y + 0.82, tall ? 1.05 : 0.85, MAT.leaf);
      box(g, x + 0.3, y + 0.3, tall ? 1.05 : 0.85, x + 0.7, y + 0.7, tall ? 1.45 : 1.15, MAT.leaf2);
    });
  };
  // conference table + meeting screen
  for (let x = 24; x <= 33; x++) for (let y = 5; y <= 7; y++) { block(x, y); put(x, y, g => box(g, x, y, 0.62, x + 1, y + 1, 0.72, MAT.darkwood)); }
  for (const [x, y] of [[24, 7], [33, 7], [24, 5], [33, 5]]) put(x, y, g => box(g, x + 0.35, y + 0.35, 0, x + 0.65, y + 0.65, 0.62, MAT.steel));
  for (let x = 27; x <= 30; x++) block(x, 2);
  put(30, 2, g => { box(g, 27, 2.3, 0, 31, 2.5, 0.5, MAT.darkwood); box(g, 27.1, 2.35, 0.5, 30.9, 2.45, 2.1, MAT.rack); faceY(g, 2.451, 27.2, 30.8, 0.6, 2.0, 0x1e2a44); });
  const confScreen = scene.add.graphics().setDepth(D(30, 2) + 2).setAlpha(0.15);
  faceY(confScreen, 2.452, 27.2, 30.8, 0.6, 2.0, 0x8b5cf6);
  faceY(confScreen, 2.453, 27.5, 29.4, 1.6, 1.75, 0xffffff, 0.9); faceY(confScreen, 2.453, 27.5, 30.2, 1.3, 1.4, 0xddd6fe, 0.9); faceY(confScreen, 2.453, 27.5, 28.8, 1.0, 1.1, 0xddd6fe, 0.9);
  // café: counter, espresso machine, cups, tables, fridge
  for (let x = 49; x <= 57; x++) { block(x, 2); put(x, 2, g => box(g, x, 2, 0, x + 1, 3, 0.9, MAT.counter)); }
  put(50, 2, g => { box(g, 50.15, 2.2, 0.9, 50.85, 2.7, 1.5, { top: 0x52525b, left: 0x3f3f46, right: 0x27272a }); faceY(g, 2.701, 50.3, 50.7, 1.05, 1.2, 0xef4444); });
  put(53, 2, g => { for (let i = 0; i < 3; i++) box(g, 53.1 + i * 0.28, 2.4, 0.9, 53.3 + i * 0.28, 2.6, 1.05, MAT.cup); });
  for (const [x, y] of [[51, 6], [55, 6], [51, 9], [55, 9]]) {
    block(x, y);
    put(x, y, g => { box(g, x + 0.42, y + 0.42, 0, x + 0.58, y + 0.58, 0.6, MAT.steel); box(g, x + 0.05, y + 0.05, 0.6, x + 0.95, y + 0.95, 0.68, MAT.wood); box(g, x + 0.6, y + 0.25, 0.68, x + 0.75, y + 0.4, 0.82, MAT.cup); });
  }
  block(57, 4); put(57, 4, g => { box(g, 57.05, 4.05, 0, 57.95, 4.95, 1.9, { top: 0xf1f5f9, left: 0xe2e8f0, right: 0xcbd5e1 }); faceY(g, 4.951, 57.15, 57.2, 1.0, 1.5, 0x94a3b8); });
  // CEO: bookshelf + armchairs
  for (const x of [6, 7]) { block(x, 2); put(x, 2, g => { box(g, x, 2.1, 0, x + 1, 2.9, 2.2, MAT.darkwood); for (let s = 0; s < 3; s++) for (let b = 0; b < 4; b++) faceY(g, 2.901, x + 0.08 + b * 0.22, x + 0.24 + b * 0.22, 0.3 + s * 0.65, 0.75 + s * 0.65 - (b % 2) * 0.1, [0x60a5fa, 0xf87171, 0xfbbf24, 0x34d399][(b + s + x) % 4]); }); }
  for (const [x, y] of [[3, 10], [7, 10]]) { block(x, y); put(x, y, g => { box(g, x + 0.1, y + 0.1, 0, x + 0.9, y + 0.9, 0.45, MAT.sofa); box(g, x + 0.1, y + 0.75, 0.45, x + 0.9, y + 0.9, 0.95, MAT.sofa); }); }
  // DevOps server racks with LEDs
  const leds = [];
  for (const x of [31, 33, 35, 37]) for (const y of [27, 28]) {
    block(x, y);
    put(x, y, g => box(g, x + 0.05, y + 0.05, 0, x + 0.95, y + 0.95, 2.1, MAT.rack));
    if (y === 28) for (let i = 0; i < 6; i++) {
      const l = scene.add.graphics().setDepth(D(x, y) + 2);
      faceY(l, y + 0.952, x + 0.15 + (i % 3) * 0.25, x + 0.3 + (i % 3) * 0.25, 0.4 + (i >> 1) * 0.45, 0.48 + (i >> 1) * 0.45, i % 4 ? 0x22c55e : 0x38bdf8);
      leds.push(l);
    }
  }
  if (!REDUCE) leds.forEach((l, i) => scene.tweens.add({ targets: l, alpha: 0.15, duration: 300 + ((i * 97) % 900), yoyo: true, repeat: -1, delay: (i * 131) % 1200 }));
  // whiteboards (Eng + QA)
  const wb = (x0, y, lines) => {
    for (let x = x0; x < x0 + 4; x++) block(x, y);
    put(x0 + 3, y, g => {
      box(g, x0, y + 0.4, 0, x0 + 0.08, y + 0.48, 0.5, MAT.steel); box(g, x0 + 3.92, y + 0.4, 0, x0 + 4, y + 0.48, 0.5, MAT.steel);
      box(g, x0, y + 0.4, 0.5, x0 + 4, y + 0.5, 1.9, MAT.board);
      lines.forEach(([c, len], i) => faceY(g, y + 0.501, x0 + 0.3, x0 + 0.3 + len, 1.6 - i * 0.22, 1.66 - i * 0.22, c));
    });
  };
  wb(5, 19, [[0x3b82f6, 2.6], [0xa855f7, 1.6], [0x3b82f6, 2.1], [0x22c55e, 1.1]]);
  wb(19, 19, [[0xef4444, 1.4], [0x22c55e, 2.8], [0x22c55e, 2.2], [0xef4444, 0.9]]);
  // Reception: counter + sofa
  for (let x = 51; x <= 54; x++) { block(x, 20); put(x, 20, g => box(g, x, 20.2, 0, x + 1, 20.9, 1.0, { top: 0xede9fe, left: 0x7c3aed, right: 0x6d28d9 })); }
  for (let x = 51; x <= 53; x++) { block(x, 28); put(x, 28, g => { box(g, x, 28.1, 0, x + 1, 28.9, 0.42, MAT.sofa); box(g, x, 28.7, 0.42, x + 1, 28.9, 0.95, MAT.sofa); }); }
  [[2, 11], [8, 11], [11, 11], [19, 2], [22, 11], [35, 2], [38, 11], [46, 11], [2, 29], [13, 29], [16, 29], [27, 29], [41, 29], [48, 29], [57, 29], [12, 15], [30, 15], [47, 15]]
    .forEach(([x, y], i) => plant(x, y, i % 3 === 0));

  // room signs
  for (const r of ROOMS) {
    const [x, y] = P(r.x + r.w / 2, r.y + r.h - 1.6, 0); // front edge: clear of the desks
    scene.add.text(x, y, r.name.toUpperCase(), { fontFamily: FONT, fontSize: '11px', fontStyle: '700', color: '#f1e6d2', backgroundColor: '#1b2030cc', padding: { x: 7, y: 3 }, resolution: 2 })
      .setOrigin(0.5).setDepth(50000);
  }

  // ---------- characters (vector, front/back views) ----------
  const people = [...roster, { id: 'founder', name: 'You', role: 'Founder', room: 'reception', look: { skin: '#e0b18f', hair: '#1f1f1f', style: 'short', shirt: '#f59e0b', pants: '#1e293b' } }];
  const roomFill = {}, chars = {}; let selId = null, bubbleZ = 0, lastFocus = -1e9;
  for (const p of people) {
    const seat = p.id === 'founder' ? FOUNDER : SEATS[p.room][(roomFill[p.room] = (roomFill[p.room] ?? -1) + 1)];
    desk(seat, p.id);
    makeTextures(scene, p);
    const shadow = scene.add.ellipse(0, 0, 30, 13, 0x0b1020, 0.32);
    const s = scene.add.sprite(0, 0, `${p.id}-back-idle`).setOrigin(0.5, 1).setScale(0.62).setInteractive({ useHandCursor: true });
    const dot = scene.add.circle(0, 0, 3.5, STATE_COLOR.idle).setStrokeStyle(1.5, 0xffffff, 0.95);
    const label = scene.add.text(0, 0, p.name, { fontFamily: FONT, fontSize: '10px', fontStyle: '600', color: '#ffffff', backgroundColor: '#0f172acc', padding: { x: 5, y: 2 }, resolution: 2 }).setOrigin(0.5, 0).setAlpha(0.85);
    const think = scene.add.text(0, 0, '•••', { fontFamily: FONT, fontSize: '13px', fontStyle: '800', color: '#713f12', backgroundColor: '#fef08a', padding: { x: 7, y: 1 }, resolution: 2 }).setOrigin(0.5, 1).setVisible(false);
    const c = chars[p.id] = { p, s, shadow, dot, label, think, seat, tx: seat[0], ty: seat[1], fx: seat[0] + 0.5, fy: seat[1] + 0.5, dir: 'back', flip: false, state: 'idle', after: null, bubble: null, phase: Math.random() * 6 };
    s.on('pointerup', ptr => ptr.getDistance() < CLICK_SLOP && onSelect(p.id)); // a drag is a pan, not a click
    s.on('pointerover', () => { c.hover = true; label.setAlpha(1); });
    s.on('pointerout', () => { c.hover = false; label.setAlpha(0.85); });
    anim(c);
  }

  // conference room clickable (polygon hit area on the floor)
  const conf = ROOMS.find(r => r.key === 'conf');
  const confPoly = new Phaser.Geom.Polygon([P(conf.x, conf.y), P(conf.x + conf.w, conf.y), P(conf.x + conf.w, conf.y + conf.h), P(conf.x, conf.y + conf.h)].map(([x, y]) => ({ x, y })));
  scene.add.zone(0, 0, CW, CH).setOrigin(0).setDepth(-99).setInteractive(confPoly, Phaser.Geom.Polygon.Contains).on('pointerup', ptr => ptr.getDistance() < CLICK_SLOP && onRoom('conf'));

  // ---------- light: day/night from the real clock ----------
  const night = scene.add.rectangle(0, 0, CW, CH, 0x141d3d, 0).setOrigin(0).setDepth(60000);
  const pools = scene.add.graphics().setDepth(60001).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0);
  const disc = (cx, cy, r, a) => poly(pools, Array.from({ length: 28 }, (_, i) => { const t = i / 28 * Math.PI * 2; return P(cx + Math.cos(t) * r, cy + Math.sin(t) * r, 0.02); }), 0xffb04a, a);
  const lamp = (cx, cy, r) => { disc(cx, cy, r, 0.07); disc(cx, cy, r * 0.66, 0.08); disc(cx, cy, r * 0.36, 0.1); };
  for (const r of ROOMS) lamp(r.x + r.w / 2, r.y + r.h / 2, Math.min(r.w, r.h) * 0.42);
  for (let x = 5; x < W - 2; x += 8) lamp(x, 15.5, 2);
  const nightness = () => { const d = new Date(), h = d.getHours() + d.getMinutes() / 60; return h >= 20 || h < 5.5 ? 1 : h >= 17.5 ? (h - 17.5) / 2.5 : h < 7.5 ? 1 - (h - 5.5) / 2 : 0; };
  function paintSky() {
    const n = nightness();
    const sky = n > 0.8 ? 0x1e2a5a : n > 0.2 ? 0xf3a46b : 0x9fd5f6;
    for (const { x, y, g } of winG) {
      g.clear();
      if (y === 0) { faceY(g, 1.001, x + 0.15, x + 0.85, 1.1, 2.7, 0xe2e8f0); faceY(g, 1.002, x + 0.22, x + 0.78, 1.18, 2.62, sky); faceY(g, 1.003, x + 0.48, x + 0.52, 1.18, 2.62, 0xe2e8f0); if (n > 0.8) faceY(g, 1.004, x + 0.3, x + 0.33, 2.2, 2.25, 0xffffff); }
      else { faceX(g, 1.001, y + 0.15, y + 0.85, 1.1, 2.7, 0xe2e8f0); faceX(g, 1.002, y + 0.22, y + 0.78, 1.18, 2.62, sky); faceX(g, 1.003, y + 0.48, y + 0.52, 1.18, 2.62, 0xe2e8f0); if (n > 0.8) faceX(g, 1.004, y + 0.62, y + 0.65, 2.3, 2.35, 0xffffff); }
    }
    night.setFillStyle(0x0d1530, 0.06 + n * 0.26); pools.setAlpha(0.55 + n * 0.45);
  }
  function paintClock() {
    const d = new Date(), g = clockG; g.clear();
    const ring = (r, c) => poly(g, Array.from({ length: 32 }, (_, i) => { const a = i / 32 * Math.PI * 2; return P(29 + Math.sin(a) * r, 1.001, 2.3 + Math.cos(a) * r); }), c);
    ring(0.6, 0x1e293b); ring(0.5, 0xffffff);
    const hand = (frac, len, w, c) => { const a = frac * Math.PI * 2; const [x0, y0] = P(29, 1.002, 2.3), [x1, y1] = P(29 + Math.sin(a) * len, 1.002, 2.3 + Math.cos(a) * len); g.lineStyle(w, c, 1).lineBetween(x0, y0, x1, y1); };
    hand(((d.getHours() % 12) + d.getMinutes() / 60) / 12, 0.28, 3, 0x0f172a);
    hand((d.getMinutes() + d.getSeconds() / 60) / 60, 0.4, 2, 0x0f172a);
    hand(d.getSeconds() / 60, 0.44, 1, 0xef4444);
  }
  paintSky(); paintClock();
  scene.time.addEvent({ delay: 1000, loop: true, callback: paintClock });
  scene.time.addEvent({ delay: 60000, loop: true, callback: paintSky });
  if (!REDUCE) scene.time.addEvent({ delay: 650, loop: true, callback: () => { // espresso steam: ambient, not an employee
    const [x, y] = P(50.5, 2.45, 1.55);
    const puff = scene.add.circle(x + (Math.random() - 0.5) * 4, y, 3 + Math.random() * 2, 0xffffff, 0.6).setDepth(D(50, 2) + 4);
    scene.tweens.add({ targets: puff, y: y - 36, x: puff.x + (Math.random() - 0.5) * 12, alpha: 0, scale: 2.4, duration: 2300, ease: 'Sine.easeOut', onComplete: () => puff.destroy() });
  } });
  { const g = scene.make.graphics({ add: false }); g.fillStyle(0xffffff).fillRect(0, 0, 7, 3); g.generateTexture('confetti', 7, 3); g.destroy(); }

  // camera: wheel zoom + drag pan; focus eases toward action when zoomed in
  const cam = scene.cameras.main; cam.setBounds(0, 0, CW, CH);
  scene.input.on('wheel', (ptr, objs, dx, dy) => cam.zoomTo(Phaser.Math.Clamp(cam.zoom * (dy > 0 ? 0.86 : 1.16), 1, 3), 180, 'Sine.easeOut'));
  scene.input.on('pointermove', ptr => { if (ptr.isDown && cam.zoom > 1) { cam.scrollX -= (ptr.x - ptr.prevPosition.x) / cam.zoom; cam.scrollY -= (ptr.y - ptr.prevPosition.y) / cam.zoom; } });

  // ---------- per-frame: walk bob, breathing, talking, depth sort ----------
  scene.tick = (t) => {
    for (const c of Object.values(chars)) {
      const [x, y] = P(c.fx, c.fy);
      const walking = c.state === 'walking', step = REDUCE ? 0 : Math.abs(Math.sin(t / 95 + c.phase));
      const bob = REDUCE ? 0 : walking ? -step * 3.5 : c.state === 'done' ? -Math.abs(Math.sin(t / 180 + c.phase)) * 7 : 0;
      const breathe = REDUCE ? 1 : walking ? 1 - step * 0.03 : 1 + Math.sin(t / 700 + c.phase) * 0.012 + (c.state === 'talking' ? Math.sin(t / 110) * 0.025 : 0);
      c.s.setPosition(x, y + bob).setScale(0.62 * (c.flip ? -1 : 1), 0.62 * breathe);
      const depth = (c.fx + c.fy - 1) * 10 + 5;
      c.s.setDepth(depth);
      c.shadow.setPosition(x, y - 1).setDepth(depth - 0.5).setScale(1 + bob * 0.03);
      c.dot.setPosition(x + 13, y - 58 + bob).setDepth(55000).setVisible(c.state !== 'idle').setScale(c.state === 'thinking' ? 1 + Math.sin(t / 160) * 0.3 : 1);
      c.label.setPosition(x, y + 5).setDepth(51000).setVisible(c.hover || c.p.id === selId || cam.zoom >= 1.6);
      if (c.think.visible) c.think.setPosition(x, y - 64 + bob + Math.sin(t / 300) * 1.5).setDepth(70000).setText('•••'.slice(0, 1 + ((t / 260 | 0) % 3)).padEnd(3, '·'));
      if (c.bubble) c.bubble.setPosition(x, y - 64 + bob);
    }
  };

  // ---------- helpers ----------
  function anim(c) {
    const atDesk = c.tx === c.seat[0] && c.ty === c.seat[1], id = c.p.id;
    if (c.state === 'walking') c.s.play(`${id}-${c.dir}-walk`, true);
    else if (c.state === 'working' && atDesk) { c.dir = 'back'; c.flip = false; c.s.play(`${id}-type`, true); }
    else if (c.state === 'done') { c.dir = 'front'; c.s.play(`${id}-cheer`, true); }
    else { if (atDesk && c.state === 'idle') { c.dir = 'front'; c.flip = false; } c.s.stop(); c.s.setTexture(`${id}-${c.dir}-idle`); }
    c.dot.setFillStyle(STATE_COLOR[c.state] ?? STATE_COLOR.idle);
    c.think.setVisible(c.state === 'thinking' && !c.bubble);
    if (c.shown !== c.state) { c.shown = c.state; onState(id, c.state); } // panel mirrors what the office shows
  }
  const faceTo = (c, dx, dy) => {
    if (Math.abs(dx) >= Math.abs(dy)) { c.dir = dx > 0 ? 'front' : 'back'; c.flip = dx < 0; }
    else { c.dir = dy > 0 ? 'front' : 'back'; c.flip = dy > 0; }
  };
  const tween = (targets, props) => new Promise(done => scene.tweens.add({ targets, ...props, onComplete: done }));

  async function walkTo(id, tx, ty, speed = 1, look) {
    const c = chars[id]; if (!c) return;
    const tok = c.walk = {}; c.dest = [tx, ty]; // a newer walk or teleportHome replaces the token and ends this one
    const path = REDUCE ? null : astar(grid, c.tx, c.ty, tx, ty);
    if (!path) { c.tx = tx; c.ty = ty; c.fx = tx + 0.5; c.fy = ty + 0.5; }
    else if (path.length) {
      const prev = c.state; c.state = 'walking'; c.think.setVisible(false);
      for (const [x, y] of path) {
        if (c.walk !== tok) return;
        const od = c.dir, of = c.flip;
        faceTo(c, x - c.tx, y - c.ty);
        if (od !== c.dir || of !== c.flip || !c.s.anims.isPlaying) anim(c);
        c.tx = x; c.ty = y;
        await tween(c, { fx: x + 0.5, fy: y + 0.5, duration: 125 / speed });
      }
      if (c.walk !== tok) return;
      c.state = c.after ?? (prev === 'walking' ? 'idle' : prev); c.after = null;
    }
    if (look) faceTo(c, look[0] - c.tx, look[1] - c.ty);
    anim(c);
  }
  const free = (x, y) => grid[y]?.[x] === 0;
  // A free tile near the target's desk that no other character is standing on or walking to.
  const taken = (me, a, b) => Object.values(chars).some(o => o.p.id !== me && ((o.dest?.[0] === a && o.dest?.[1] === b) || (o.tx === a && o.ty === b)));
  const besides = (me, id) => {
    const [x, y] = chars[id].seat;
    const ring = [[x + 1, y], [x - 1, y], [x, y + 1], [x + 1, y + 1], [x - 1, y + 1], [x, y + 2], [x + 1, y + 2], [x - 1, y + 2], [x + 2, y], [x - 2, y]];
    return ring.find(([a, b]) => free(a, b) && !taken(me, a, b)) || ring.find(([a, b]) => free(a, b)) || [x, y + 1];
  };
  const cafeSpots = []; for (let y = 4; y <= 11; y++) for (let x = 49; x <= 57; x++) if (free(x, y)) cafeSpots.push([x, y]);

  return {
    ids: Object.keys(chars),
    home: (id, sp) => walkTo(id, ...chars[id].seat, sp, [chars[id].seat[0], chars[id].seat[1] - 1]),
    visit: (id, target, sp) => chars[target] ? walkTo(id, ...besides(id, target), sp, chars[target].seat) : Promise.resolve(),
    toConf: (id, i, sp) => walkTo(id, ...CONF_SEATS[i % CONF_SEATS.length], sp, [28.5, 6]),
    toCafe: (id, i, sp) => walkTo(id, ...cafeSpots[(i * 7) % cafeSpots.length], sp, [53, 13]),
    toFounder: (id, sp) => walkTo(id, FOUNDER[0] + 1, FOUNDER[1], sp, FOUNDER),
    teleportHome(id) { const c = chars[id]; c.walk = null; c.dest = null; scene.tweens.killTweensOf(c); c.tx = c.seat[0]; c.ty = c.seat[1]; c.fx = c.tx + 0.5; c.fy = c.ty + 0.5; c.dir = 'back'; c.flip = false; c.state = 'idle'; c.after = null; anim(c); this.bubble(id, null); },
    state(id, st) { const c = chars[id]; if (!c) return; if (c.state === 'walking') { c.after = st; return; } c.state = st; anim(c); },
    getState: id => chars[id]?.state,
    bubble(id, text, kind = 'say', ms = 3500) {
      const c = chars[id]; if (!c) return;
      if (c.bubble) { const old = c.bubble; c.bubble = null; scene.tweens.add({ targets: old, alpha: 0, duration: 120, onComplete: () => old.destroy() }); }
      if (!text) { anim(c); return; }
      const [bg, fg] = { say: [0xffffff, '#0f172a'], info: [0xeef2ff, '#312e81'], bug: [0xfee2e2, '#991b1b'], ok: [0xdcfce7, '#166534'] }[kind] || [0xffffff, '#0f172a'];
      // Desks sit ~60px apart, so keep bubbles narrow and short; the full text is in the feed and inspector.
      const t = String(text), short = t.length > 80 ? t.slice(0, 77) + '…' : t;
      const txt = scene.add.text(0, -14, short, { fontFamily: FONT, fontSize: '12px', color: fg, wordWrap: { width: 150 }, lineSpacing: 2, resolution: 2 }).setOrigin(0.5, 1);
      const w = txt.width + 20, h = txt.height + 12;
      const g = scene.add.graphics();
      g.fillStyle(0x0b1020, 0.2).fillRoundedRect(-w / 2 + 2, -h - 8 + 3, w, h, 10);
      g.fillStyle(bg, 1).fillRoundedRect(-w / 2, -h - 8, w, h, 10).fillTriangle(-7, -9, 7, -9, 0, 0);
      const b = c.bubble = scene.add.container(0, 0, [g, txt]).setDepth(90000 + (++bubbleZ % 9000)).setScale(0.5).setAlpha(0); // newest bubble on top
      c.think.setVisible(false);
      scene.tweens.add({ targets: b, scale: 1, alpha: 1, duration: 280, ease: 'Back.easeOut' });
      scene.time.delayedCall(ms, () => { if (c.bubble === b) { c.bubble = null; anim(c); scene.tweens.add({ targets: b, alpha: 0, scale: 0.92, y: b.y - 6, duration: 220, onComplete: () => b.destroy() }); } });
    },
    glow(id) {
      const sc = screens[id]; if (!sc) return;
      scene.tweens.killTweensOf(sc);
      sc.setAlpha(1); scene.tweens.add({ targets: sc, alpha: 0.3, duration: 1600, ease: 'Sine.easeOut' });
    },
    // floating "work points" rising off a desk (genre staple: progress you can see)
    floatUp(id, text, color = '#0369a1') {
      const c = chars[id]; if (!c) return;
      const [x, y] = P(c.seat[0] + 0.5, c.seat[1] - 0.5, 1.4);
      const t = scene.add.text(x + (Math.random() - 0.5) * 14, y, text, { fontFamily: FONT, fontSize: '11px', fontStyle: '800', color, backgroundColor: '#ffffffee', padding: { x: 5, y: 2 }, resolution: 2 })
        .setOrigin(0.5, 1).setDepth(92000).setScale(0.4).setAlpha(0);
      scene.tweens.chain({ targets: t, tweens: [
        { scale: 1, alpha: 1, duration: 180, ease: 'Back.easeOut' },
        { y: y - 46, alpha: 0, duration: 1500, ease: 'Sine.easeIn' }], onComplete: () => t.destroy() });
    },
    // bug found: bouncing "!" over the owner + a red flash on their room floor
    alarm(id) {
      const c = chars[id]; if (!c) return;
      const mark = scene.add.text(0, 0, '!', { fontFamily: FONT, fontSize: '18px', fontStyle: '900', color: '#ffffff', backgroundColor: '#ef4444', padding: { x: 7, y: 1 }, resolution: 2 }).setOrigin(0.5, 1).setDepth(93000);
      const ev = scene.time.addEvent({ delay: 16, loop: true, callback: () => { const [x, y] = P(c.fx, c.fy); mark.setPosition(x, y - 76 - Math.abs(Math.sin(scene.time.now / 140)) * 8); } });
      scene.time.delayedCall(3200, () => { ev.remove(); scene.tweens.add({ targets: mark, alpha: 0, scale: 0.5, duration: 200, onComplete: () => mark.destroy() }); });
      const r = ROOMS.find(r => r.key === c.p.room); if (!r) return;
      const g = scene.add.graphics().setDepth(-90).setAlpha(0);
      top(g, r.x + 1, r.y + 1, r.x + r.w - 1, r.y + r.h - 1, 0.02, 0xef4444, 0.35);
      scene.tweens.add({ targets: g, alpha: 1, duration: 220, yoyo: true, repeat: 2, onComplete: () => g.destroy() });
    },
    // pass / success: expanding ring on the floor under someone
    ring(id, color = 0x22c55e) {
      const c = chars[id]; if (!c) return;
      const [x, y] = P(c.fx, c.fy);
      const e = scene.add.ellipse(x, y, 20, 10).setStrokeStyle(3, color, 1).setDepth((c.fx + c.fy) * 10 + 4);
      scene.tweens.add({ targets: e, scaleX: 3.2, scaleY: 3.2, alpha: 0, duration: 900, ease: 'Cubic.easeOut', onComplete: () => e.destroy() });
    },
    confScreen(on) { scene.tweens.add({ targets: confScreen, alpha: on ? 1 : 0.15, duration: 600 }); },
    select(id) { selId = id; for (const c of Object.values(chars)) { c.s.setTint(c.p.id === id ? 0xfff1c1 : 0xffffff); c.label.setBackgroundColor(c.p.id === id ? '#7c3aed' : '#0f172acc'); } if (id) this.focus(id, true); },
    // Throttled so parallel stages don't swing the camera between people every few hundred ms.
    focus(id, force) {
      const c = chars[id]; if (!c || cam.zoom <= 1.1 || (!force && scene.time.now - lastFocus < 1500)) return;
      lastFocus = scene.time.now; const [x, y] = P(c.fx, c.fy); cam.pan(x, y - 30, REDUCE ? 0 : 700, 'Sine.easeInOut');
    },
    confetti() {
      if (REDUCE) return;
      const [x, y] = P(53, 7, 3);
      const e = scene.add.particles(x, y, 'confetti', { speed: { min: 140, max: 380 }, angle: { min: 200, max: 340 }, gravityY: 420, lifespan: 2800, rotate: { start: 0, end: 540 },
        tint: [0x8b5cf6, 0xf59e0b, 0x22c55e, 0x38bdf8, 0xf43f5e, 0xfacc15], scale: { min: 0.8, max: 1.6 }, emitting: false }).setDepth(95000);
      e.explode(140); scene.time.delayedCall(800, () => e.explode(90)); scene.time.delayedCall(4000, () => e.destroy());
    },
  };
}

// ---------- vector people: drawn at 2x into textures, three tones per garment ----------
function makeTextures(scene, p) {
  for (const f of ['front-idle', 'front-walk0', 'front-walk1', 'back-idle', 'back-walk0', 'back-walk1', 'type0', 'type1', 'cheer0', 'cheer1']) {
    const g = scene.make.graphics({ add: false });
    g.scaleCanvas(2, 2);
    drawPerson(g, p.look, f);
    g.generateTexture(`${p.id}-${f}`, 64, 100);
    g.destroy();
  }
  const mk = (k, fs, rate) => scene.anims.create({ key: `${p.id}-${k}`, frames: fs.map(f => ({ key: `${p.id}-${f}` })), frameRate: rate, repeat: -1 });
  mk('front-walk', ['front-walk0', 'front-idle', 'front-walk1', 'front-idle'], 9);
  mk('back-walk', ['back-walk0', 'back-idle', 'back-walk1', 'back-idle'], 9);
  mk('type', ['type0', 'type1'], 7);
  mk('cheer', ['cheer0', 'cheer1'], 4);
}

function drawPerson(g, L, f) {
  const T3 = h => [shade(h, 1.15), shade(h, 1), shade(h, 0.78)];
  const [sL, sM, sD] = T3(L.shirt), [, pM, pD] = T3(L.pants), [kL, kM, kD] = T3(L.skin), [hL, hM, hD] = T3(L.hair);
  const back = f.startsWith('back') || f.startsWith('type');
  const cx = 16, lift = f === 'cheer1' ? -2 : 0;
  const R = (x, y, w, h, c, r = 0) => { g.fillStyle(c, 1); r ? g.fillRoundedRect(x, y + lift, w, h, r) : g.fillRect(x, y + lift, w, h); };
  const C = (x, y, r, c) => { g.fillStyle(c, 1); g.fillCircle(x, y + lift, r); };
  const half = (x, y, r, c, right) => { g.fillStyle(c, 1); g.beginPath(); g.slice(x, y + lift, r, Phaser.Math.DegToRad(right ? -90 : 90), Phaser.Math.DegToRad(right ? 90 : 270), false); g.fillPath(); };
  const w0 = f.endsWith('walk0'), w1 = f.endsWith('walk1');
  // legs + shoes
  R(11, 34 - (w0 ? 2 : 0), 4.6, 12, pM, 2); R(16.4, 34 - (w1 ? 2 : 0), 4.6, 12, pD, 2);
  R(10.4, 44.5 - (w0 ? 2 : 0), 5.6, 3, 0x1f2937, 1.5); R(16, 44.5 - (w1 ? 2 : 0), 5.6, 3, 0x111827, 1.5);
  if (!back && L.style === 'long') R(8.5, 10, 15, 15, hD, 5);
  // arms
  if (f.startsWith('cheer')) { R(5, 8, 4, 15, sM, 2); R(23, 8, 4, 15, sD, 2); C(7, 7.5, 2.6, kM); C(25, 7.5, 2.6, kD); }
  else if (f.startsWith('type')) { const up = f === 'type0'; R(6.5, 21, 4, 9, sM, 2); R(21.5, 21, 4, 9, sD, 2); C(9.5, up ? 29 : 30.5, 2.4, kM); C(22.5, up ? 30.5 : 29, 2.4, kD); }
  else { const sw = w0 ? 1.6 : w1 ? -1.6 : 0; R(6.5, 21 + sw, 4, 13, sM, 2); R(21.5, 21 - sw, 4, 13, sD, 2); C(8.5, 34.5 + sw, 2.4, kM); C(23.5, 34.5 - sw, 2.4, kD); }
  // torso: lit face + shade face + shoulder cap
  R(9.5, 20, 13, 16, sM, 4);
  g.fillStyle(sD, 1); g.fillRoundedRect(16, 20 + lift, 6.5, 16, { tl: 0, tr: 4, bl: 0, br: 4 });
  R(9.5, 19.5, 13, 3.5, sL, 2);
  if (!back) R(14.6, 20, 2.8, 2.5, kD, 1);
  R(14.3, 16.5, 3.4, 4, kD, 1);
  // head: a dome in two flat halves
  half(cx, 12, 7, back ? hM : kL, false); half(cx, 12, 7, back ? hD : kD, true);
  if (back) {
    C(cx - 2.6, 8, 2.2, hL);
    if (L.style === 'long') R(9, 12, 14, 11, hD, 4);
    if (L.style === 'bun') C(cx, 3.8, 3.2, hM);
    if (L.style === 'bob') R(9, 11, 14, 7, hD, 3);
  } else {
    g.fillStyle(hM, 1); g.beginPath(); g.slice(cx, 11.2, 7.4, Math.PI, 0, false); g.fillPath();
    g.fillStyle(hD, 1); g.beginPath(); g.slice(cx, 11.2, 7.4, -Math.PI / 2, 0, false); g.fillPath();
    if (L.style === 'bun') C(cx, 3.8, 3.2, hM);
    if (L.style === 'spiky') { g.fillStyle(hM, 1); for (let i = 0; i < 4; i++) g.fillTriangle(10 + i * 3.6, 6.5 + lift, 13.6 + i * 3.6, 6.5 + lift, 11.8 + i * 3.6, 2.6 + lift); }
    if (L.style === 'bob' || L.style === 'long') { R(8.6, 10, 3, 9, hM, 1.5); R(20.4, 10, 3, 9, hD, 1.5); }
    R(12.4, 12, 1.8, 2.4, 0x1f2937, 0.9); R(17.8, 12, 1.8, 2.4, 0x1f2937, 0.9);
    R(14.6, 15.6, 2.8, 1, 0x9a3b3b, 0.5);
    g.fillStyle(0xf87171, 0.25); g.fillCircle(11.4, 15 + lift, 1.4); g.fillCircle(20.6, 15 + lift, 1.4);
  }
}

// ---------- A* on the tile grid (4-neighbour) ----------
// ponytail: linear-scan open list; fine for a 60×32 grid, swap in a heap if the map grows a lot.
export function astar(grid, sx, sy, tx, ty) {
  if (sx === tx && sy === ty) return [];
  const key = (x, y) => y * W + x;
  const open = [[sx, sy]], gs = new Map([[key(sx, sy), 0]]), from = new Map(), closed = new Set();
  const f = (x, y) => gs.get(key(x, y)) + Math.abs(x - tx) + Math.abs(y - ty);
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (f(...open[i]) < f(...open[bi])) bi = i;
    const [x, y] = open.splice(bi, 1)[0];
    if (x === tx && y === ty) {
      const path = []; let k = key(x, y);
      while (k !== key(sx, sy)) { path.unshift([k % W, (k / W) | 0]); k = from.get(k); }
      return path;
    }
    closed.add(key(x, y));
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, nk = key(nx, ny);
      if (nx < 0 || ny < 0 || nx >= W || ny >= H || closed.has(nk)) continue;
      if (grid[ny][nx] !== 0 && !(nx === tx && ny === ty)) continue;
      const ng = gs.get(key(x, y)) + 1;
      if (ng < (gs.get(nk) ?? Infinity)) { gs.set(nk, ng); from.set(nk, key(x, y)); if (!open.some(([a, b]) => a === nx && b === ny)) open.push([nx, ny]); }
    }
  }
  return null;
}
