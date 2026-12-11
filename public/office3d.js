// NEXUS office in 3D (three.js): glass-walled cabins on the same 60×32 floor plan as the 2D office.
// Same API as office.js, so app.js's event pipeline drives it unchanged. 1 tile = 1 world unit: tile (x, y) → world (x, 0, y).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { W, H, ROOMS, SEATS, CONF_SEATS, FOUNDER, astar } from './office.js';

const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
const CLICK_SLOP = 6;      // px between pointerdown and pointerup that still counts as a click, not an orbit
const STEP_MS = 150;       // one tile of walking at 1× speed
const SEAT_Y = 0.46;       // stool height: seated characters drop onto it
const now = () => performance.now();
const IDLE_FRAME_MS = 33; // ~30fps unless the camera is moving: the office is mostly gentle idle motion
const STATE_COLOR = { idle: '#94a3b8', thinking: '#facc15', working: '#22d3ee', talking: '#4ade80', meeting: '#a78bfa', blocked: '#ef4444', done: '#4ade80', walking: '#cbd5e1' };

export function createOffice(parent, roster, { onSelect, onRoom, onState = () => {}, peek = () => '' }) {
  const host = typeof parent === 'string' ? document.getElementById(parent) : parent;
  return Promise.resolve(build(host, roster, onSelect, onRoom, onState, peek));
}

function build(host, roster, onSelect, onRoom, onState, peek) {
  // ---------- renderer, camera, controls ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping; renderer.toneMappingExposure = 1.0; // filmic, game-like contrast
  renderer.domElement.className = 'o3-canvas';
  window.nexusRenderInfo = renderer.info;
  const labels = new CSS2DRenderer();
  labels.domElement.className = 'o3-overlay';
  host.prepend(renderer.domElement, labels.domElement); // both sit under #hud / #view in the stage

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1d222c);
  scene.fog = new THREE.Fog(0x1d222c, 110, 190);
  const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 400);
  const HOME_TARGET = new THREE.Vector3(W / 2, 0, H / 2 + 1);
  const HOME_OFFSET = new THREE.Vector3(26, 52, 46);
  camera.position.copy(HOME_TARGET).add(HOME_OFFSET);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(HOME_TARGET);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, minDistance: 6, maxDistance: 120, maxPolarAngle: Math.PI / 2 - 0.12, screenSpacePanning: false });

  const fit = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h); labels.setSize(w, h);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  new ResizeObserver(fit).observe(host); fit();

  // ---------- light ----------
  // Interior rig: cool sky fill + warm bounce from the floor (no black crush), a key with shadows, a warm shadowless fill from the other side.
  // Realistic look: image-based light from a prefiltered studio room (reflections on glass/metal, soft ambient), computed once.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; pmrem.dispose();
  scene.environmentIntensity = 0.55;
  const hemi = new THREE.HemisphereLight(0xdfe8ff, 0x5a4636, 0.45); scene.add(hemi);
  const fill = new THREE.DirectionalLight(0xffd2a1, 0.35); fill.position.set(W / 2 - 40, 30, H / 2 - 30); scene.add(fill);
  const sun = new THREE.DirectionalLight(0xfff1dc, 3);
  sun.position.set(W / 2 + 30, 60, H / 2 + 25); sun.target.position.set(W / 2, 0, H / 2);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; // soft, acne-free
  Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 40, bottom: -40, near: 10, far: 160 });
  scene.add(sun, sun.target);

  // ---------- materials + box helper ----------
  // Physically based materials with procedural canvas textures (no image downloads): wood grain, planks, carpet, tile, concrete.
  const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...o });
  const ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const tex = (draw, rx = 1, ry = 1, size = 256) => {
    const cv = Object.assign(document.createElement('canvas'), { width: size, height: size }), x = cv.getContext('2d');
    draw(x, size);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = ANISO;
    return t;
  };
  const speckle = (x, n, s, a) => { for (let i = 0; i < n; i++) { x.fillStyle = Math.random() < 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a})`; x.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 2, 1 + Math.random() * 2); } };
  const P = { // painters: each fills a white-based pattern that the material colour tints
    planks: (x, s) => { x.fillStyle = '#fff'; x.fillRect(0, 0, s, s); const h = s / 6;
      for (let r = 0; r < 6; r++) { const off = (r % 2) * s / 2; x.fillStyle = `rgba(0,0,0,${0.04 + Math.random() * 0.08})`; x.fillRect(0, r * h, s, h);
        for (let g = 0; g < 7; g++) { x.strokeStyle = 'rgba(60,30,10,.1)'; x.beginPath(); const y = r * h + 3 + Math.random() * (h - 6); x.moveTo(0, y); x.bezierCurveTo(s / 3, y + 2, s * 2 / 3, y - 2, s, y); x.stroke(); }
        x.fillStyle = 'rgba(0,0,0,.35)'; x.fillRect(0, r * h, s, 1.5); x.fillRect(off, r * h, 1.5, h); } },
    grain: (x, s) => { x.fillStyle = '#fff'; x.fillRect(0, 0, s, s);
      for (let i = 0; i < 40; i++) { x.strokeStyle = `rgba(70,35,10,${0.05 + Math.random() * 0.1})`; x.lineWidth = 1 + Math.random() * 2; x.beginPath(); const y = Math.random() * s; x.moveTo(0, y); x.bezierCurveTo(s / 3, y + 6 * Math.random(), s * 2 / 3, y - 6 * Math.random(), s, y); x.stroke(); } },
    carpet: (x, s) => { x.fillStyle = '#fff'; x.fillRect(0, 0, s, s); speckle(x, 9000, s, 0.07); },
    tile: (x, s) => { x.fillStyle = '#fff'; x.fillRect(0, 0, s, s); speckle(x, 2500, s, 0.04); x.fillStyle = 'rgba(0,0,0,.28)'; for (let i = 0; i < 4; i++) { x.fillRect(i * s / 4, 0, 2, s); x.fillRect(0, i * s / 4, s, 2); } },
    concrete: (x, s) => { x.fillStyle = '#fff'; x.fillRect(0, 0, s, s);
      for (let i = 0; i < 60; i++) { const r = 10 + Math.random() * 40, cx = Math.random() * s, cy = Math.random() * s, g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, `rgba(0,0,0,${Math.random() * 0.06})`); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(cx - r, cy - r, r * 2, r * 2); }
      speckle(x, 5000, s, 0.05); },
    plaster: (x, s) => { x.fillStyle = '#fff'; x.fillRect(0, 0, s, s); speckle(x, 3000, s, 0.03); },
    scribble: (x, s) => { x.fillStyle = '#fbfbf8'; x.fillRect(0, 0, s, s); x.lineWidth = 2; x.lineCap = 'round';
      [['#1d4ed8', 20, 30], ['#b91c1c', 120, 40], ['#15803d', 60, 150], ['#111827', 170, 160]].forEach(([c, ox, oy]) => { x.strokeStyle = c; x.strokeRect(ox, oy, 50, 28);
        for (let i = 0; i < 3; i++) { x.beginPath(); x.moveTo(ox + 6, oy + 38 + i * 9); x.lineTo(ox + 20 + Math.random() * 40, oy + 38 + i * 9); x.stroke(); } });
      x.strokeStyle = '#111827'; x.beginPath(); x.moveTo(72, 44); x.lineTo(118, 54); x.moveTo(110, 48); x.lineTo(118, 54); x.lineTo(108, 58); x.stroke(); },
  };
  const M = {
    hall: std(0xb9b4ac, { map: tex(P.concrete, 12, 7), roughness: 0.75 }), wall: std(0xeeeae2, { map: tex(P.plaster), roughness: 0.9 }), wallTop: std(0x3d3f45, { roughness: 0.6, metalness: 0.3 }),
    glass: std(0xe6f2ff, { transparent: true, opacity: 0.14, roughness: 0.04, metalness: 0, envMapIntensity: 2.2, depthWrite: false }),
    wood: std(0xc79a6c, { map: tex(P.grain), roughness: 0.55 }), dark: std(0x5a3d2b, { map: tex(P.grain), roughness: 0.6 }),
    steel: std(0xb9bec8, { metalness: 0.85, roughness: 0.32 }), rack: std(0x202329, { metalness: 0.5, roughness: 0.45 }), base: std(0x2a2b30, { map: tex(P.concrete, 6, 3), roughness: 0.9 }),
    pot: std(0xb8684a, { roughness: 0.8 }), leaf: std(0x3f7d45, { roughness: 0.6 }), leaf2: std(0x5c9a55, { roughness: 0.6 }), sofa: std(0x5d6b85, { map: tex(P.carpet), roughness: 0.95 }),
    white: std(0xf3f1ec, { roughness: 0.4 }), counter: std(0xe8e2d6, { map: tex(P.concrete), roughness: 0.3 }),
    key: std(0x26282d, { roughness: 0.5 }), chair: std(0x2c3038, { map: tex(P.carpet), roughness: 0.95 }), frame: std(0x2a2c31, { metalness: 0.6, roughness: 0.4 }),
    window: std(0xa9c8e6, { emissive: 0x6d8fb3, emissiveIntensity: 0.9, roughness: 0.05, metalness: 0.2 }), // daylight outside
    shade: std(0xfff1d6, { emissive: 0xffd9a0, emissiveIntensity: 1.2, roughness: 0.9 }),
    board: std(0xffffff, { map: tex(P.scribble), roughness: 0.25 }),
    rugRed: std(0x7a3a30, { map: tex(P.carpet, 3, 2), roughness: 1 }), rugGrey: std(0x3b404b, { map: tex(P.carpet, 6, 3), roughness: 1 }), rugBlue: std(0x34465e, { map: tex(P.carpet, 3, 2), roughness: 1 }),
  };
  const boxG = new THREE.BoxGeometry(1, 1, 1);
  // Everything that never moves is baked into one merged mesh per material (~15 draw calls instead of ~1.5k).
  const buckets = new Map(), tmp = new THREE.Object3D();
  const stat = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, ry = 0) => {
    tmp.position.set(x, y, z); tmp.scale.set(sx, sy, sz); tmp.rotation.set(0, ry, 0); tmp.updateMatrix();
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(tmp.matrix);
    (buckets.get(mat) || buckets.set(mat, []).get(mat)).push(g);
  };
  // A box from (x0, y0, z0) to (x1, y1, z1) in world units (x/z = tile coords, y = height).
  const box = (x0, y0, z0, x1, y1, z1, mat) => stat(boxG, mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0);
  const bake = () => {
    for (const [mat, geos] of buckets) {
      const m = new THREE.Mesh(mergeGeometries(geos), mat);
      m.castShadow = mat !== M.glass; m.receiveShadow = true; scene.add(m);
      geos.forEach(g => g.dispose());
    }
    buckets.clear();
  };

  // ---------- logic grid (same rules as the 2D office: walls, doors, blocked furniture) ----------
  const grid = Array.from({ length: H }, () => Array(W).fill(0));
  for (let x = 0; x < W; x++) grid[0][x] = grid[H - 1][x] = 1;
  for (let y = 0; y < H; y++) grid[y][0] = grid[y][W - 1] = 1;
  for (const r of ROOMS) {
    for (let x = r.x; x < r.x + r.w; x++) grid[r.y][x] = grid[r.y + r.h - 1][x] = 1;
    for (let y = r.y; y < r.y + r.h; y++) grid[y][r.x] = grid[y][r.x + r.w - 1] = 1;
    const cx = r.x + Math.floor(r.w / 2), dy = r.y < 15 ? r.y + r.h - 1 : r.y;
    grid[dy][cx - 1] = grid[dy][cx] = 0;
  }
  const block = (x, y) => (grid[y][x] = 2);
  const confLook = ([x, y]) => (y === 6 ? [28, 6] : [x, 6]); // sit square to the table, never at an angle
  const free = (x, y) => grid[y]?.[x] === 0;

  // ---------- ground, slab, room floors ----------
  box(-0.6, -1.8, -0.6, W + 0.6, -0.3, H + 0.6, M.base); // diorama plinth: the office floats as a toy model
  box(0, -0.3, 0, W, 0, H, M.hall);
  const floors = [];
  for (const r of ROOMS) {
    const pat = r.mat === 'plank' ? P.planks : r.mat === 'tile' ? P.tile : P.carpet, rep = r.mat === 'plank' ? 3 : r.mat === 'tile' ? 1.5 : 4;
    const col = { plank: 0xa98360, tile: 0xd9d5cd }[r.mat] ?? { conf: 0x4b505b, product: 0x58625e, eng: 0x525a68, qa: 0x5b5764, devops: 0x4e5754, growth: 0x60574f }[r.key] ?? 0x555a60;
    const f = new THREE.Mesh(new THREE.PlaneGeometry(r.w - 0.2, r.h - 0.2), std(col, { map: tex(pat, r.w / rep, r.h / rep), roughness: { plank: 0.5, tile: 0.25, carpet: 0.95 }[r.mat] }));
    f.rotation.x = -Math.PI / 2; f.position.set(r.x + r.w / 2, 0.005, r.y + r.h / 2); f.receiveShadow = true; f.userData.room = r.key;
    scene.add(f); floors.push(f);
  }

  // ---------- walls: solid shell at the back, low front edge, glass cabin partitions inside ----------
  const T = 0.14; // wall thickness
  const isWall = (x, y) => grid[y]?.[x] === 1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!isWall(x, y)) continue;
    const back = x === 0 || y === 0, front = x === W - 1 || y === H - 1;
    // Join to a neighbour only along a real wall run: two parallel walls one tile apart (back-to-back cabins)
    // must not be stitched together by a stub on every tile.
    const L = isWall(x - 1, y) && (isWall(x - 2, y) || isWall(x + 1, y)), R = isWall(x + 1, y) && (isWall(x + 2, y) || isWall(x - 1, y));
    const U = isWall(x, y - 1) && (isWall(x, y - 2) || isWall(x, y + 1)), D = isWall(x, y + 1) && (isWall(x, y + 2) || isWall(x, y - 1));
    const segs = [];
    if (L || R) segs.push([L ? x : x + 0.5 - T, y + 0.5 - T / 2, R ? x + 1 : x + 0.5 + T, y + 0.5 + T / 2]);
    if (U || D) segs.push([x + 0.5 - T / 2, U ? y : y + 0.5 - T, x + 0.5 + T / 2, D ? y + 1 : y + 0.5 + T]);
    if (!segs.length) segs.push([x + 0.5 - T, y + 0.5 - T, x + 0.5 + T, y + 0.5 + T]);
    for (const [x0, z0, x1, z1] of segs) {
      if (back && segs.length === 1 && (x + y) % 4) { // window bay: sill, glass, header, a mullion on the tile edge
        const alongX = x1 - x0 > z1 - z0;
        box(x0, 0, z0, x1, 0.8, z1, M.wall); box(x0, 0.8, z0 - 0.02, x1, 0.85, z1 + 0.02, M.frame); box(x0, 0.85, z0, x1, 2.25, z1, M.window);
        box(x0, 2.25, z0, x1, 2.6, z1, M.wall); box(x0, 2.6, z0, x1, 2.7, z1, M.wallTop);
        if (alongX) box(x, 0.85, z0 - 0.02, x + 0.05, 2.25, z1 + 0.02, M.frame); else box(x0 - 0.02, 0.85, y, x1 + 0.02, 2.25, y + 0.05, M.frame);
      } else if (back) { box(x0, 0, z0, x1, 2.6, z1, M.wall); box(x0, 2.6, z0, x1, 2.7, z1, M.wallTop); }
      else if (front) box(x0, 0, z0, x1, 0.35, z1, M.wall);
      else { box(x0, 0, z0, x1, 0.3, z1, M.wall); box(x0, 0.3, z0, x1, 1.55, z1, M.glass); box(x0, 1.55, z0, x1, 1.62, z1, M.steel); }
    }
  }

  // ---------- desks: each agent's monitor is a live canvas showing what they are doing ----------
  const screens = {}, screenMeshes = [];
  const colG = new THREE.CylinderGeometry(0.025, 0.025, 0.34, 8), rbU = new RoundedBoxGeometry(1, 1, 1, 2, 0.15), mugG = new THREE.CylinderGeometry(0.04, 0.035, 0.1, 12);
  const rbox = (x0, y0, z0, x1, y1, z1, mat) => stat(rbU, mat, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0);
  // an office chair at (cx, cz) for someone facing yaw: 5-star base, gas column, seat, backrest
  const chair = (cx, cz, yaw) => {
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; stat(boxG, M.rack, cx + Math.sin(a) * 0.14, 0.04, cz + Math.cos(a) * 0.14, 0.04, 0.035, 0.28, a); }
    stat(colG, M.steel, cx, 0.22, cz);
    stat(rbU, M.chair, cx, SEAT_Y - 0.035, cz, 0.46, 0.07, 0.44, yaw);
    stat(boxG, M.rack, cx - fx * 0.2, 0.55, cz - fz * 0.2, 0.05, 0.22, 0.03, yaw);
    stat(rbU, M.chair, cx - fx * 0.22, 0.82, cz - fz * 0.22, 0.42, 0.46, 0.06, yaw);
  };
  const potG = new THREE.CylinderGeometry(0.2, 0.15, 0.4, 12), leafG = new THREE.IcosahedronGeometry(1, 0);
  const desk = (seat, id) => {
    const [sx, sy] = seat, dz = sy - 1; block(sx, dz);
    box(sx + 0.03, 0.72, dz + 0.08, sx + 0.97, 0.76, dz + 0.92, M.wood);                       // top
    box(sx + 0.06, 0, dz + 0.12, sx + 0.1, 0.72, dz + 0.88, M.steel);                           // leg panel
    box(sx + 0.6, 0, dz + 0.12, sx + 0.94, 0.72, dz + 0.88, M.white);                           // drawer pedestal
    for (const y of [0.24, 0.48]) box(sx + 0.62, y, dz + 0.88, sx + 0.92, y + 0.012, dz + 0.886, M.rack);
    box(sx + 0.74, 0.6, dz + 0.886, sx + 0.8, 0.62, dz + 0.9, M.steel);
    box(sx + 0.38, 0.76, dz + 0.24, sx + 0.62, 0.775, dz + 0.42, M.rack);                      // monitor foot, neck, bezel
    box(sx + 0.47, 0.76, dz + 0.3, sx + 0.53, 1.02, dz + 0.34, M.rack);
    box(sx + 0.12, 1.0, dz + 0.26, sx + 0.88, 1.5, dz + 0.32, M.rack);
    const cv = document.createElement('canvas'); cv.width = 192; cv.height = 112;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.44), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, fog: false }));
    scr.position.set(sx + 0.5, 1.25, dz + 0.325); scr.userData.screen = id; scene.add(scr); screenMeshes.push(scr);
    box(sx + 0.24, 0.76, dz + 0.55, sx + 0.72, 0.782, dz + 0.7, M.key);                         // keyboard, mouse, mug
    stat(rbU, M.key, sx + 0.82, 0.775, dz + 0.62, 0.06, 0.03, 0.1);
    stat(mugG, M.white, sx + 0.14, 0.81, dz + 0.4);
    chair(sx + 0.5, sy + 0.5, Math.PI);
    screens[id] = { ctx: cv.getContext('2d'), cv, tex, glow: 0, mode: '', last: 0, seed: [...id].reduce((a, ch) => a + ch.charCodeAt(0), 0) };
  };
  const plant = (x, y, tall) => {
    block(x, y);
    stat(potG, M.pot, x + 0.5, 0.2, y + 0.5);
    const r = tall ? 0.42 : 0.34; stat(leafG, tall ? M.leaf : M.leaf2, x + 0.5, tall ? 0.85 : 0.68, y + 0.5, r, r, r);
  };

  // conference room: table + wall screen (lights up during meetings)
  for (let x = 24; x <= 33; x++) for (let y = 5; y <= 7; y++) block(x, y);
  box(24.1, 0.68, 5.1, 33.9, 0.76, 7.9, M.dark);
  for (const [x, z] of [[24.6, 5.6], [33.4, 5.6], [24.6, 7.4], [33.4, 7.4]]) box(x - 0.08, 0, z - 0.08, x + 0.08, 0.68, z + 0.08, M.steel);
  for (let x = 27; x <= 30; x++) block(x, 2);
  box(27, 0, 2.2, 31, 0.5, 2.5, M.dark); box(27.1, 0.5, 2.3, 30.9, 2.2, 2.4, M.rack);
  for (const [x, y] of CONF_SEATS) { const [lx, ly] = confLook([x, y]); chair(x + 0.5, y + 0.5, Math.atan2(lx - x, ly - y)); }
  box(22.6, 0.006, 3.3, 35.4, 0.016, 9.7, M.rugGrey);
  const confMat = new THREE.MeshBasicMaterial({ color: 0x2e2450, toneMapped: false });
  const confScr = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.5), confMat); confScr.position.set(29, 1.35, 2.41); scene.add(confScr);
  let confOn = 0, confWant = 0;
  // café
  for (let x = 49; x <= 57; x++) block(x, 2);
  box(49, 0, 2, 58, 0.95, 3, M.counter); box(50.15, 0.95, 2.2, 50.85, 1.5, 2.7, M.rack);
  for (const [x, y] of [[51, 6], [55, 6], [51, 9], [55, 9]]) { block(x, y); box(x + 0.45, 0, y + 0.45, x + 0.55, 0.65, y + 0.55, M.steel); box(x + 0.05, 0.65, y + 0.05, x + 0.95, 0.71, y + 0.95, M.wood); }
  block(57, 4); box(57.05, 0, 4.05, 57.95, 1.9, 4.95, M.steel); box(57.03, 1.2, 4.9, 57.97, 1.21, 4.96, M.rack); box(57.15, 1.3, 4.95, 57.2, 1.7, 5, M.rack); // fridge
  box(53, 0.95, 2.25, 54, 0.958, 2.75, M.steel); // sink
  // CEO bookshelf + armchairs
  for (const x of [6, 7]) block(x, 2);
  box(6, 0, 2.1, 8, 2.2, 2.9, M.dark);
  const books = [0x6b7f99, 0x9a5a4f, 0xc9b27c, 0x5f7d68].map(c => std(c, { roughness: 0.8 }));
  for (let s = 0; s < 3; s++) for (let b = 0; b < 8; b++) box(6.1 + b * 0.22, 0.3 + s * 0.65, 2.88, 6.25 + b * 0.22, 0.75 + s * 0.65 - (b % 2) * 0.1, 2.92, books[(b + s) % 4]);
  for (const [x, y] of [[3, 10], [7, 10]]) { block(x, y); rbox(x + 0.1, 0.08, y + 0.1, x + 0.9, 0.45, y + 0.9, M.sofa); rbox(x + 0.1, 0.4, y + 0.72, x + 0.9, 0.95, y + 0.92, M.sofa);
    rbox(x + 0.04, 0.08, y + 0.12, x + 0.16, 0.62, y + 0.9, M.sofa); rbox(x + 0.84, 0.08, y + 0.12, x + 0.96, 0.62, y + 0.9, M.sofa); }
  box(2.2, 0.006, 8.4, 9, 0.016, 11.8, M.rugRed);
  const shadeG = new THREE.CylinderGeometry(0.15, 0.2, 0.25, 16, 1, true), baseG = new THREE.CylinderGeometry(0.14, 0.15, 0.03, 16);
  const lamp = (x, y) => { block(x, y); stat(baseG, M.rack, x + 0.5, 0.015, y + 0.5); box(x + 0.48, 0, y + 0.48, x + 0.52, 1.45, y + 0.52, M.steel); stat(shadeG, M.shade, x + 0.5, 1.5, y + 0.5); };
  lamp(5, 10); lamp(55, 28);
  // DevOps server racks with blinking LEDs
  const tmpC = new THREE.Color();
  const leds = new THREE.InstancedMesh(boxG, new THREE.MeshBasicMaterial({ toneMapped: false }), 24), LED_ON = new THREE.Color(0x4ade80), LED_OFF = new THREE.Color(0x14532d);
  let li = 0;
  for (const x of [31, 33, 35, 37]) for (const y of [27, 28]) {
    block(x, y); box(x + 0.05, 0, y + 0.05, x + 0.95, 2.1, y + 0.95, M.rack);
    if (y === 28) for (let i = 0; i < 6; i++, li++) {
      tmp.position.set(x + 0.225 + (i % 3) * 0.25, 0.44 + (i >> 1) * 0.45, y + 0.96); tmp.scale.set(0.15, 0.08, 0.02); tmp.updateMatrix();
      leds.setMatrixAt(li, tmp.matrix); leds.setColorAt(li, LED_ON);
    }
  }
  scene.add(leds);
  // whiteboards (Eng + QA)
  for (const x0 of [5, 19]) { for (let x = x0; x < x0 + 4; x++) block(x, 19); box(x0, 0.5, 19.4, x0 + 4, 1.9, 19.5, M.board); box(x0, 0.48, 19.38, x0 + 4, 0.52, 19.52, M.frame); box(x0, 0, 19.42, x0 + 0.08, 0.5, 19.48, M.steel); box(x0 + 3.92, 0, 19.42, x0 + 4, 0.5, 19.48, M.steel); }
  // reception counter + sofa
  for (let x = 51; x <= 54; x++) block(x, 20);
  box(51, 0, 20.3, 55, 0.98, 20.9, M.dark); box(50.95, 0.98, 20.2, 55.05, 1.03, 20.95, M.white); // reception desk
  for (let x = 51; x <= 53; x++) block(x, 28);
  rbox(51, 0.08, 28.1, 54, 0.45, 28.9, M.sofa); rbox(51, 0.4, 28.68, 54, 0.95, 28.92, M.sofa);
  for (const cx of [51.5, 52.5, 53.5]) rbox(cx - 0.45, 0.45, 28.2, cx + 0.45, 0.55, 28.7, M.sofa);   // seat cushions
  box(50.8, 0.006, 25.8, 55.2, 0.016, 29.6, M.rugBlue);
  for (let x = 51; x <= 53; x++) block(x, 27);
  box(51.2, 0.38, 27.15, 53.8, 0.42, 27.85, M.wood); for (const [lx, lz] of [[51.3, 27.25], [53.7, 27.25], [51.3, 27.75], [53.7, 27.75]]) box(lx - 0.02, 0, lz - 0.02, lx + 0.02, 0.38, lz + 0.02, M.steel);
  [[2, 11], [8, 11], [11, 11], [19, 2], [22, 11], [35, 2], [38, 11], [46, 11], [2, 29], [13, 29], [16, 29], [27, 29], [41, 29], [48, 29], [57, 29], [12, 15], [30, 15], [47, 15]]
    .forEach(([x, y], i) => plant(x, y, i % 3 === 0));

  // room signs
  for (const r of ROOMS) {
    const el = document.createElement('div'); el.className = 'o3-sign'; el.textContent = r.name;
    const o = new CSS2DObject(el); o.position.set(r.x + r.w / 2, 0.1, r.y + r.h - 1.3); scene.add(o);
  }

  // ---------- people: low-poly, built from the roster's look ----------
  const people = [...roster, { id: 'founder', name: 'You', role: 'Founder', room: 'reception', look: { skin: '#e0b18f', hair: '#1f1f1f', style: 'short', shirt: '#f59e0b', pants: '#1e293b' } }];
  // Realistic proportions (~1.7 m, head = 1/7 of height) with knees, elbows, a face, shoes and hair.
  // Each rigid body part is ONE mesh: its pieces are merged with per-vertex colours, and all people share one material.
  const PG = {
    thigh: new THREE.CapsuleGeometry(0.068, 0.3, 4, 10), shin: new THREE.CapsuleGeometry(0.052, 0.3, 4, 10), shoe: new RoundedBoxGeometry(0.11, 0.07, 0.25, 2, 0.03),
    upper: new THREE.CapsuleGeometry(0.048, 0.2, 4, 10), fore: new THREE.CapsuleGeometry(0.042, 0.19, 4, 10), hand: new RoundedBoxGeometry(0.07, 0.1, 0.04, 2, 0.018),
    torso: new THREE.CapsuleGeometry(0.15, 0.2, 6, 14), pelvis: new RoundedBoxGeometry(0.31, 0.16, 0.2, 2, 0.06), neck: new THREE.CylinderGeometry(0.05, 0.055, 0.1, 10),
    collar: new THREE.TorusGeometry(0.068, 0.018, 6, 16),
    head: new THREE.SphereGeometry(0.115, 24, 18), eye: new THREE.SphereGeometry(0.014, 8, 6), nose: new THREE.ConeGeometry(0.018, 0.045, 8), ear: new THREE.SphereGeometry(0.025, 8, 6),
    brow: new THREE.BoxGeometry(0.045, 0.009, 0.01), mouth: new THREE.BoxGeometry(0.04, 0.008, 0.01),
    cap: new THREE.SphereGeometry(0.124, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
    back: new THREE.SphereGeometry(0.128, 24, 12, Math.PI * 0.85, Math.PI * 1.3, Math.PI * 0.3, Math.PI * 0.45), // hair at the back and sides, face left open
    longBack: new THREE.SphereGeometry(0.13, 24, 14, Math.PI * 0.85, Math.PI * 1.3, Math.PI * 0.3, Math.PI * 0.6),
    bun: new THREE.SphereGeometry(0.055, 12, 10), tail: new RoundedBoxGeometry(0.2, 0.26, 0.06, 2, 0.03), spike: new THREE.ConeGeometry(0.035, 0.09, 6),
  };
  const pmat = std(0xffffff, { vertexColors: true, roughness: 0.7 });
  const e3 = new THREE.Euler(), m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3();
  const part = pieces => {
    const geos = pieces.map(([geo, col, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0]) => {
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      g.applyMatrix4(m4.compose(p3.set(x, y, z), q4.setFromEuler(e3.set(rx, ry, rz)), s3.set(sx, sy, sz)));
      const c = new THREE.Color(col), n = g.attributes.position.count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) c.toArray(a, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
    });
    const m = new THREE.Mesh(mergeGeometries(geos), pmat); geos.forEach(g => g.dispose()); return m;
  };
  function makePerson(L) {
    const g = new THREE.Group(), sk = L.skin, hr = L.hair, sh = L.shirt, pa = L.pants, shoe = '#1c1c1f';
    const pivot = (parent, x, y) => { const p = new THREE.Group(); p.position.set(x, y, 0); parent.add(p); return p; };
    g.add(part([[PG.pelvis, pa, 0, 0.88], [PG.torso, sh, 0, 1.12, 0, 1.18, 1, 0.72], [PG.neck, sk, 0, 1.41], [PG.collar, sh, 0, 1.37, 0, 1, 1, 0.8, Math.PI / 2]]));
    const leg = x => { const hip = pivot(g, x, 0.84); hip.add(part([[PG.thigh, pa, 0, -0.2]])); const knee = pivot(hip, 0, -0.42); knee.add(part([[PG.shin, pa, 0, -0.18], [PG.shoe, shoe, 0, -0.39, 0.05]])); return [hip, knee]; };
    const arm = x => { const sho = pivot(g, x, 1.32); sho.add(part([[PG.upper, sh, 0, -0.14]])); const el = pivot(sho, 0, -0.28); el.add(part([[PG.fore, sh, 0, -0.13], [PG.hand, sk, 0, -0.3]])); return [sho, el]; };
    const [hipL, kneeL] = leg(-0.095), [hipR, kneeR] = leg(0.095), [shL, elL] = arm(-0.205), [shR, elR] = arm(0.205);
    const head = pivot(g, 0, 1.46);
    const face = [[PG.head, sk, 0, 0.1, 0, 0.92, 1.08, 1], [PG.nose, sk, 0, 0.085, 0.118, 1, 1, 1, Math.PI / 2], [PG.mouth, '#9b4a45', 0, 0.045, 0.106]];
    for (const ex of [-1, 1]) face.push([PG.eye, '#1b1b1f', ex * 0.038, 0.115, 0.1], [PG.brow, hr, ex * 0.038, 0.142, 0.104], [PG.ear, sk, ex * 0.105, 0.095, 0, 0.6, 1, 1]);
    const st = L.style;
    face.push([PG.cap, hr, 0, 0.11, -0.008, 0.95, 1.05, 1.02, -0.45]);
    if (st === 'bob' || st === 'long' || st === 'bun') face.push([st === 'long' ? PG.longBack : PG.back, hr, 0, 0.1, 0, 0.95, 1.08, 1.04]);
    if (st === 'long') face.push([PG.tail, hr, 0, -0.03, -0.1]);
    if (st === 'bun') face.push([PG.bun, hr, 0, 0.2, -0.085]);
    if (st === 'spiky') for (let i = 0; i < 5; i++) face.push([PG.spike, hr, -0.06 + i * 0.03, 0.225, -0.01, 1, 1, 1, -0.2, 0, (2 - i) * 0.25]);
    head.add(part(face));
    // ponytail: no cast/receive shadow on people (self-shadow creases, ~200 shadow-pass draws); a blob contact shadow grounds them instead
    return { g, hipL, kneeL, hipR, kneeR, shL, elL, shR, elR, head };
  }

  const chars = {}, roomFill = {}, pickables = [];
  for (const p of people) {
    const seat = p.id === 'founder' ? FOUNDER : SEATS[p.room][(roomFill[p.room] = (roomFill[p.room] ?? -1) + 1)];
    desk(seat, p.id);
    const rig = makePerson(p.look);
    rig.g.traverse(o => { if (o.isMesh) { o.userData.id = p.id; pickables.push(o); } });
    scene.add(rig.g);
    // HTML tag above the head: bubble, "thinking" dots, and a state dot + name
    const tag = document.createElement('div'); tag.className = 'o3-tag';
    const think = document.createElement('div'); think.className = 'o3-think'; think.innerHTML = '<i></i><i></i><i></i>';
    const name = document.createElement('div'); name.className = 'o3-name';
    const dot = document.createElement('i'); const nm = document.createElement('span'); nm.textContent = p.name; name.append(dot, nm);
    tag.append(think, name);
    const tagObj = new CSS2DObject(tag); tagObj.center.set(0.5, 1); tagObj.position.y = 1.8; rig.g.add(tagObj);
    const c = chars[p.id] = { p, rig, tag, think, name, dot, seat, tx: seat[0], ty: seat[1], fx: seat[0] + 0.5, fy: seat[1] + 0.5,
      yaw: Math.PI, yawTo: Math.PI, state: 'idle', after: null, bubble: null, walk: null, dest: null, tw: null, phase: Math.random() * 6, hover: false };
    setState(c);
  }

  bake();

  // ---------- tiny tween engine, stepped by the frame loop ----------
  const tweens = new Set();
  const addTween = (dur, step) => { const tw = { t0: now(), dur, step }; const p = new Promise(done => (tw.done = done)); tweens.add(tw); return [tw, p]; };

  // ---------- state → tag + pose (pose is applied per frame) ----------
  function setState(c) {
    c.dot.style.background = STATE_COLOR[c.state] || STATE_COLOR.idle;
    c.tag.dataset.state = c.state;
    c.think.hidden = !(c.state === 'thinking' && !c.bubble);
    if (c.shown !== c.state) { c.shown = c.state; onState(c.p.id, c.state); }
  }
  const atDesk = c => c.tx === c.seat[0] && c.ty === c.seat[1];
  const CONF_SET = new Set(CONF_SEATS.map(([x, y]) => `${x},${y}`)), atConf = c => CONF_SET.has(`${c.tx},${c.ty}`);

  function paintScreen(id, t) {
    const s = screens[id], c = chars[id];
    const mode = !atDesk(c) || c.state === 'walking' ? 'away' : c.state;
    const animated = mode === 'working' || mode === 'thinking' || s.glow > 0;
    if (mode === s.mode && !(animated && t - s.last > 140)) return;
    s.mode = mode; s.last = t;
    const { ctx, cv } = s, w = cv.width, h = cv.height;
    ctx.fillStyle = { working: '#0b1530', thinking: '#1a1730', blocked: '#4a0f12', done: '#0f3a22', away: '#0d1220' }[mode] || '#111a2e';
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    if (mode === 'working') { // scrolling code: the agent is writing
      const off = Math.floor(t / 140);
      for (let i = 0; i < 9; i++) {
        const n = (s.seed * 7 + (i + off) * 13) % 97;
        ctx.fillStyle = ['#7dd3fc', '#c4b5fd', '#86efac', '#fda4af', '#fde68a'][n % 5];
        ctx.fillRect(10 + (n % 4) * 12, 8 + i * 11, 30 + (n * 3) % 120, 5);
      }
    } else if (mode === 'thinking') {
      const k = Math.floor(t / 300) % 3;
      for (let i = 0; i < 3; i++) { ctx.fillStyle = i === k ? '#fde047' : '#6b6340'; ctx.beginPath(); ctx.arc(w / 2 - 28 + i * 28, h / 2, 9, 0, 7); ctx.fill(); }
    } else if (mode === 'blocked') {
      ctx.fillStyle = '#fca5a5'; ctx.font = 'bold 64px sans-serif'; ctx.fillText('!', w / 2, h / 2 + 22);
    } else if (mode === 'done') {
      ctx.strokeStyle = '#86efac'; ctx.lineWidth = 12; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(w / 2 - 30, h / 2); ctx.lineTo(w / 2 - 6, h / 2 + 22); ctx.lineTo(w / 2 + 34, h / 2 - 24); ctx.stroke();
    } else { // idle / away / talking: a quiet screensaver with the agent's initial
      ctx.fillStyle = '#334155'; ctx.font = 'bold 40px sans-serif'; ctx.fillText(c.p.name[0], w / 2, h / 2 + 14);
    }
    if (s.glow > 0) { ctx.fillStyle = `rgba(125,211,252,${s.glow * 0.45})`; ctx.fillRect(0, 0, w, h); }
    s.tex.needsUpdate = true;
  }

  // ---------- movement ----------
  const yawFor = (dx, dz) => Math.atan2(dx, dz); // local +z is the face
  async function walkTo(id, tx, ty, speed = 1, look) {
    const c = chars[id]; if (!c) return;
    const tok = c.walk = {}; c.dest = [tx, ty]; // a newer walk or teleportHome replaces the token and ends this one
    const path = REDUCE ? null : astar(grid, c.tx, c.ty, tx, ty);
    if (!path) { c.tx = tx; c.ty = ty; c.fx = tx + 0.5; c.fy = ty + 0.5; }
    else if (path.length) {
      const prev = c.state; c.state = 'walking'; setState(c);
      for (const [x, y] of path) {
        if (c.walk !== tok) return;
        c.yawTo = yawFor(x - c.tx, y - c.ty);
        const fx0 = c.fx, fy0 = c.fy; c.tx = x; c.ty = y;
        const [tw, done] = addTween(STEP_MS / speed, k => { c.fx = fx0 + (x + 0.5 - fx0) * k; c.fy = fy0 + (y + 0.5 - fy0) * k; });
        c.tw = tw; await done;
      }
      if (c.walk !== tok) return;
      c.state = c.after ?? (prev === 'walking' ? 'idle' : prev); c.after = null;
    }
    if (look) c.yawTo = yawFor(look[0] + 0.5 - c.fx, look[1] + 0.5 - c.fy);
    setState(c);
  }
  const taken = (me, a, b) => Object.values(chars).some(o => o.p.id !== me && ((o.dest?.[0] === a && o.dest?.[1] === b) || (o.tx === a && o.ty === b)));
  const besides = (me, id, at = chars[id].seat) => {
    const [x, y] = at;
    const ring = [[x + 1, y], [x - 1, y], [x, y + 1], [x + 1, y + 1], [x - 1, y + 1], [x, y + 2], [x + 1, y + 2], [x - 1, y + 2], [x + 2, y], [x - 2, y]];
    return ring.find(([a, b]) => free(a, b) && !taken(me, a, b)) || ring.find(([a, b]) => free(a, b)) || [x, y + 1];
  };
  const cafeSpots = []; for (let y = 4; y <= 11; y++) for (let x = 49; x <= 57; x++) if (free(x, y)) cafeSpots.push([x, y]);

  // ---------- effects ----------
  const fx = new Set(); // per-frame effect callbacks; return false when finished
  const roomFlash = {};
  function confettiBurst() {
    const N = 260, geo = new THREE.PlaneGeometry(0.14, 0.07), m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
    const mesh = new THREE.InstancedMesh(geo, m, N); scene.add(mesh);
    const cols = [0x8b5cf6, 0xf59e0b, 0x22c55e, 0x38bdf8, 0xf43f5e, 0xfacc15].map(h => new THREE.Color(h));
    const P = Array.from({ length: N }, () => ({ p: new THREE.Vector3(53 + (Math.random() - 0.5) * 2, 3, 7 + (Math.random() - 0.5) * 2),
      v: new THREE.Vector3((Math.random() - 0.5) * 9, 6 + Math.random() * 6, (Math.random() - 0.5) * 9), r: new THREE.Euler(Math.random() * 6, Math.random() * 6, 0), s: Math.random() * 8 + 2 }));
    P.forEach((_, i) => mesh.setColorAt(i, cols[i % cols.length]));
    const d = new THREE.Object3D(), t0 = now(); let prev = t0;
    fx.add(t => {
      const dt = Math.min(0.05, (t - prev) / 1000); prev = t;
      P.forEach((q, i) => {
        q.v.y -= 9 * dt; q.v.multiplyScalar(0.985); q.p.addScaledVector(q.v, dt);
        if (q.p.y < 0.02) { q.p.y = 0.02; q.v.set(0, 0, 0); } else { q.r.x += q.s * dt; q.r.y += q.s * dt * 0.7; }
        d.position.copy(q.p); d.rotation.copy(q.r); d.updateMatrix(); mesh.setMatrixAt(i, d.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (t - t0 > 4500) { scene.remove(mesh); geo.dispose(); m.dispose(); return false; }
    });
  }

  // ---------- picking: click a person → select; click the conference floor → transcript ----------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const pick = (e, objs) => {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera); return ray.intersectObjects(objs, false)[0];
  };
  let down = null, hoverId = null, selId = null;
  renderer.domElement.addEventListener('pointerdown', e => (down = [e.clientX, e.clientY]));
  renderer.domElement.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) >= CLICK_SLOP) return; // that was an orbit/pan
    const hit = pick(e, pickables);
    if (hit) return onSelect(hit.object.userData.id);
    if (walking) { // click the floor: the founder walks there
      if (!ray.ray.intersectPlane(GROUND, tmpV)) return;
      const tx = Math.floor(tmpV.x), ty = Math.floor(tmpV.z), f = chars.founder;
      if (free(tx, ty) && astar(grid, f.tx, f.ty, tx, ty)) { walkTo('founder', tx, ty, 1.6); api.ring('founder', 0xfbbf24); } // unreachable: ignore, never teleport
      return;
    }
    if (pick(e, floors)?.object.userData.room === 'conf') onRoom('conf');
  });
  const GROUND = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), tmpV = new THREE.Vector3();
  const peekEl = Object.assign(document.createElement('div'), { className: 'o3-peek', hidden: true }); host.append(peekEl);
  renderer.domElement.addEventListener('pointerleave', () => (peekEl.hidden = true));
  renderer.domElement.addEventListener('pointermove', e => {
    if (e.buttons) return;
    const id = pick(e, pickables)?.object.userData.id || null;
    const sid = !id && pick(e, screenMeshes)?.object.userData.screen; // hover a monitor: what is this agent working on?
    const txt = sid && peek(sid);
    peekEl.hidden = !txt;
    if (txt) { const r = host.getBoundingClientRect(); peekEl.textContent = txt; peekEl.style.left = `${e.clientX - r.left + 14}px`; peekEl.style.top = `${e.clientY - r.top + 14}px`; }
    renderer.domElement.style.cursor = id || txt ? 'pointer' : '';
    if (id === hoverId) return;
    if (hoverId) chars[hoverId].hover = false;
    hoverId = id; if (id) chars[id].hover = true;
  });

  // ---------- camera fly: select flies into the person's cabin; focus follows action when zoomed in ----------
  let fly = null, lastFocus = -1e9, follow = null;
  const flyTo = (target, dist, dir = camera.position.clone().sub(controls.target).normalize()) =>
    (fly = { t0: now(), p0: camera.position.clone(), q0: controls.target.clone(), target: target.clone(), pos: target.clone().addScaledVector(dir, dist) });
  const ease = k => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
  const overview = () => flyTo(HOME_TARGET, HOME_OFFSET.length(), HOME_OFFSET.clone().normalize());
  const topView = () => flyTo(new THREE.Vector3(W / 2, 0, H / 2), 64, new THREE.Vector3(0, 1, 0.03).normalize());
  const toRoom = r => flyTo(new THREE.Vector3(r.x + r.w / 2, 0, r.y + r.h / 2), 24, HOME_OFFSET.clone().normalize());
  controls.addEventListener('start', () => (fly = null)); // the user grabbed the camera: stop flying
  const selRing = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.46, 40), new THREE.MeshBasicMaterial({ color: 0xa78bfa, transparent: true, opacity: 0.9, toneMapped: false }));
  selRing.rotation.x = -Math.PI / 2; selRing.visible = false; scene.add(selRing);

  // contact shadows: one soft blob per person, all in one instanced draw
  const blobCv = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }), bx = blobCv.getContext('2d');
  const grad = bx.createRadialGradient(32, 32, 0, 32, 32, 32); grad.addColorStop(0, 'rgba(20,14,30,0.55)'); grad.addColorStop(1, 'rgba(20,14,30,0)');
  bx.fillStyle = grad; bx.fillRect(0, 0, 64, 64);
  const charList = Object.values(chars), blobG = new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2);
  const blobs = new THREE.InstancedMesh(blobG, new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(blobCv), transparent: true, depthWrite: false }), charList.length);
  blobs.renderOrder = 1; scene.add(blobs);

  // ---------- day / night: the light follows the run, morning at kickoff → dusk at ship ----------
  const DAY = { bg: new THREE.Color(0x1d222c), sun: new THREE.Color(0xfff1dc), sky: new THREE.Color(0xdfe8ff) };
  const DUSK = { bg: new THREE.Color(0x0d0f17), sun: new THREE.Color(0xff8a4a), sky: new THREE.Color(0x6f74b0) };
  let tod = 0, todWant = 0;
  const WIN_DAY = new THREE.Color(0x6d8fb3), WIN_DUSK = new THREE.Color(0xc0643a);
  function dayNight(k) {
    scene.background.lerpColors(DAY.bg, DUSK.bg, k); scene.fog.color.copy(scene.background);
    sun.color.lerpColors(DAY.sun, DUSK.sun, k); sun.intensity = 3 - k * 1.6;
    sun.position.set(W / 2 + 30 - k * 55, 60 - k * 32, H / 2 + 25);
    hemi.color.lerpColors(DAY.sky, DUSK.sky, k); hemi.intensity = 0.45 - k * 0.15; scene.environmentIntensity = 0.55 - k * 0.3;
    M.window.emissive.lerpColors(WIN_DAY, WIN_DUSK, k); M.window.emissiveIntensity = 0.9 - k * 0.3; // sky outside the windows
  }

  // ---------- walk mode: you are the founder; people near you are louder ----------
  let walking = false;
  function proximity() {
    const f = chars.founder;
    for (const c of charList) {
      const d = Math.hypot(c.fx - f.fx, c.fy - f.fy), lvl = d < 4 ? 2 : d < 10 ? 1 : 0;
      c.near = d < 5;
      if (c.prox === lvl) continue;
      c.prox = lvl; c.tag.style.fontSize = ['11px', '12px', '15px'][lvl]; c.tag.style.opacity = lvl ? '' : '0.35';
    }
  }
  function setWalk(on) {
    walking = on; walkBtn.setAttribute('aria-pressed', on);
    if (on) { const f = chars.founder; flyTo(new THREE.Vector3(f.fx, 0.9, f.fy), 16); follow = null; }
    else { for (const c of charList) { c.prox = null; c.near = false; c.tag.style.fontSize = c.tag.style.opacity = ''; } overview(); }
  }

  // ---------- minimap + camera buttons + reactions (one small DOM panel, redrawn 5×/s) ----------
  const MS = 3.2, map = document.createElement('div'); map.className = 'o3-map';
  map.innerHTML = `<canvas width="${W * MS}" height="${H * MS}" aria-label="Minimap: click to fly there"></canvas><div class="o3-cam">
    <button data-a="home" title="Whole office (H)">⌂ Office</button><button data-a="top" title="Top view (T)">▦ Top</button><button data-a="walk" aria-pressed="false" title="Walk around as the founder (W)">🚶 Walk</button></div>`;
  host.append(map);
  const mapCv = map.querySelector('canvas'), mctx = mapCv.getContext('2d'), walkBtn = map.querySelector('[data-a="walk"]');
  let lastMap = 0;
  function drawMap() {
    mctx.fillStyle = '#b9b4ac'; mctx.fillRect(0, 0, mapCv.width, mapCv.height);
    for (const r of ROOMS) { mctx.fillStyle = r.floor; mctx.fillRect((r.x + 0.3) * MS, (r.y + 0.3) * MS, (r.w - 0.6) * MS, (r.h - 0.6) * MS); }
    for (const c of charList) {
      const me = c.p.id === 'founder';
      mctx.fillStyle = me ? '#fbbf24' : STATE_COLOR[c.state] || STATE_COLOR.idle;
      mctx.beginPath(); mctx.arc(c.fx * MS, c.fy * MS, me ? 4 : c.p.id === selId ? 4 : 2.6, 0, 7); mctx.fill();
      if (me || c.p.id === selId) { mctx.strokeStyle = '#fff'; mctx.lineWidth = 1.5; mctx.stroke(); }
    }
    const v = controls.target; mctx.strokeStyle = '#1e1b4b'; mctx.lineWidth = 1.5; mctx.strokeRect(v.x * MS - 8, v.z * MS - 5, 16, 10); // where the camera looks
  }
  mapCv.addEventListener('click', e => {
    const r = mapCv.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * W, z = ((e.clientY - r.top) / r.height) * H;
    flyTo(new THREE.Vector3(x, 0, z), Math.min(camera.position.distanceTo(controls.target), 30));
  });
  map.querySelector('.o3-cam').addEventListener('click', e => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'home') overview(); else if (a === 'top') topView(); else if (a === 'walk') setWalk(!walking);
  });

  const REACT = { '👏': '😊', '🔥': '😎', '❤️': '🥰', '❓': '🤔', '☕': '☕' };
  const react = document.createElement('div'); react.className = 'o3-react'; react.setAttribute('role', 'toolbar'); react.setAttribute('aria-label', 'React to the selected person');
  react.innerHTML = Object.keys(REACT).map(e => `<button title="Send ${e}">${e}</button>`).join('');
  host.append(react);
  react.addEventListener('click', e => {
    const em = e.target.closest('button')?.textContent; if (!em) return;
    const f = chars.founder;
    const to = selId || (walking && charList.filter(c => c !== f).sort((a, b) => Math.hypot(a.fx - f.fx, a.fy - f.fy) - Math.hypot(b.fx - f.fx, b.fy - f.fy))[0]?.p.id);
    if (!to) { react.classList.add('nudge'); setTimeout(() => react.classList.remove('nudge'), 600); return; } // nobody to react to: click a person first
    api.emote(to, em); setTimeout(() => api.emote(to, REACT[em]), 700);
  });

  // keyboard: 1–9, 0 = rooms, H = whole office, T = top, W = walk
  addEventListener('keydown', e => {
    if (e.target.closest?.('input, textarea, select, dialog') || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase(), n = '1234567890'.indexOf(k);
    if (n >= 0 && ROOMS[n]) toRoom(ROOMS[n]); else if (k === 'h') overview(); else if (k === 't') topView(); else if (k === 'w') setWalk(!walking);
  });

  // ---------- frame loop ----------
  let lastDraw = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    const moving = controls.update() || fly; // OrbitControls returns true while it changes the camera (incl. damping)
    if (!moving && t - lastDraw < IDLE_FRAME_MS) return;
    lastDraw = t;
    for (const tw of tweens) { const k = Math.min(1, (t - tw.t0) / tw.dur); tw.step(k); if (k >= 1) { tweens.delete(tw); tw.done(); } }
    for (const f of fx) if (f(t) === false) fx.delete(f);
    const near = camera.position.distanceTo(controls.target) < 30;
    const a = REDUCE ? 0 : t; // animation clock: frozen under reduced motion
    for (const c of Object.values(chars)) {
      const { g, hipL, kneeL, hipR, kneeR, shL, elL, shR, elR, head } = c.rig;
      const desk = atDesk(c), seated = (desk || atConf(c)) && c.state !== 'walking' && c.state !== 'done';
      const base = seated ? SEAT_Y + 0.07 - 0.84 : 0; // hips on the chair seat
      let lift = 0, hL = 0, hR = 0, kL = 0.05, kR = 0.05, aL = 0, aR = 0, eL = -0.15, eR = -0.15, sz = 0.06, headX = 0, headY = 0;
      if (seated) { hL = hR = -Math.PI / 2 + 0.05; kL = kR = Math.PI / 2 - 0.05; aL = aR = -0.25; eL = eR = -1.0; } // hands in the lap
      switch (c.state) {
        case 'walking': { const w = Math.sin(a / 90 + c.phase); hL = w * 0.55; hR = -hL; kL = 0.1 + Math.max(0, hL) * 1.3; kR = 0.1 + Math.max(0, hR) * 1.3; aL = -w * 0.45; aR = -aL; eL = eR = -0.35; lift = Math.abs(Math.cos(a / 90 + c.phase)) * 0.035; break; }
        case 'working': { const tap = Math.sin(a / 60 + c.phase) * 0.08; aL = aR = -0.5; eL = -1.15 + tap; eR = -1.15 - tap; headX = 0.06; break; }
        case 'thinking': aR = -1.2; eR = -2.1; headX = -0.06 + Math.sin(a / 500) * 0.06; headY = 0.15; if (!seated) { aL = -0.8; eL = -1.5; } break; // hand to chin
        case 'talking': aR = -0.5 + Math.sin(a / 160) * 0.35; eR = -1.0; aL = -0.35; eL = -0.7 + Math.sin(a / 210) * 0.2; headY = Math.sin(a / 300) * 0.25; break;
        case 'meeting': aL = aR = -0.6; eL = eR = -0.9; headY = Math.sin(a / 900 + c.phase) * 0.4; break; // hands on the table, looking round
        case 'done': lift = Math.abs(Math.sin(a / 220 + c.phase)) * 0.3; aL = aR = -2.9; eL = eR = -0.2; sz = 0.3; break;
        case 'blocked': headX = 0.4; if (!seated) { aL = aR = 0.05; } break;
      }
      if (c.hop) { const k = (t - c.hop) / 450; if (k < 1) lift += Math.sin(k * Math.PI) * 0.3; else c.hop = 0; } // reaction hop
      hipL.rotation.x = hL; hipR.rotation.x = hR; kneeL.rotation.x = kL; kneeR.rotation.x = kR;
      shL.rotation.x = aL; shR.rotation.x = aR; shL.rotation.z = -sz; shR.rotation.z = sz; elL.rotation.x = eL; elR.rotation.x = eR;
      head.rotation.set(headX, headY, 0);
      g.scale.y = 1 + Math.sin(a / 1100 + c.phase) * 0.006; // breathing
      c.lift = lift;
      const y = base + lift, lean = seated && desk ? 0.1 : 0; // pull up to the desk
      let d = c.yawTo - c.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); c.yaw += REDUCE ? d : d * 0.2; // turn the short way round
      g.rotation.y = c.yaw;
      g.position.set(c.fx + Math.sin(c.yaw) * lean, y, c.fy + Math.cos(c.yaw) * lean);
      c.name.classList.toggle('show', c.hover || c.p.id === selId || (walking ? c.near : near));
      paintScreen(c.p.id, t);
    }
    charList.forEach((c, i) => { // blob under the feet; shrinks as they leave the floor
      const s = Math.max(0.5, 1 - (c.lift || 0) * 1.2);
      tmp.position.set(c.fx, 0.022, c.fy); tmp.scale.set(s, 1, s); tmp.rotation.set(0, 0, 0); tmp.updateMatrix(); blobs.setMatrixAt(i, tmp.matrix);
    });
    blobs.instanceMatrix.needsUpdate = true;
    for (const s of Object.values(screens)) if (s.glow > 0) s.glow = Math.max(0, s.glow - 0.012);
    if (!REDUCE && Math.random() < 0.5) { const i = (Math.random() * 24) | 0; leds.getColorAt(i, tmpC); leds.setColorAt(i, tmpC.equals(LED_ON) ? LED_OFF : LED_ON); leds.instanceColor.needsUpdate = true; }
    confOn += (confWant - confOn) * 0.06; confMat.color.setRGB(0.18 + confOn * 0.37, 0.14 + confOn * 0.22, 0.31 + confOn * 0.66);
    const fid = walking ? 'founder' : selId;
    if (fid) {
      const c = chars[fid]; selRing.visible = true; selRing.position.set(c.fx, 0.03, c.fy);
      if (!fly && follow) { follow.set(c.fx - follow.x, 0, c.fy - follow.z); camera.position.add(follow); controls.target.add(follow); } // follow cam: keep the user's angle, move with them
      follow = new THREE.Vector3(c.fx, 0, c.fy);
    } else { selRing.visible = false; follow = null; }
    if (fly) {
      const k = REDUCE ? 1 : Math.min(1, (t - fly.t0) / 900), e = ease(k);
      controls.target.lerpVectors(fly.q0, fly.target, e); camera.position.lerpVectors(fly.p0, fly.pos, e);
      if (k >= 1) fly = null;
    }
    if (Math.abs(todWant - tod) > 0.002) dayNight(tod += (todWant - tod) * 0.04);
    if (walking) proximity();
    if (t - lastMap > 200) { lastMap = t; drawMap(); }
    renderer.render(scene, camera); labels.render(scene, camera);
  }
  requestAnimationFrame(frame);

  // ---------- API (same shape as office.js, plus 3D-only extras: emote, link, time) ----------
  const fileG = new THREE.BoxGeometry(0.22, 0.28, 0.04), api = {
    ids: Object.keys(chars),
    home: (id, sp) => walkTo(id, ...chars[id].seat, sp, [chars[id].seat[0], chars[id].seat[1] - 1]),
    visit: (id, target, sp) => chars[target] ? walkTo(id, ...besides(id, target), sp, chars[target].seat) : Promise.resolve(),
    toConf: (id, i, sp) => { const st = CONF_SEATS[i % CONF_SEATS.length]; return walkTo(id, ...st, sp, confLook(st)); },
    toCafe: (id, i, sp) => walkTo(id, ...cafeSpots[(i * 7) % cafeSpots.length], sp, [53, 7]),
    toFounder: (id, sp) => { const f = chars.founder, at = [f.tx, f.ty]; return walkTo(id, ...besides(id, 'founder', at), sp, at); }, // the founder may have walked off
    teleportHome(id) {
      const c = chars[id]; c.walk = null; c.dest = null;
      if (c.tw) { tweens.delete(c.tw); c.tw = null; } // abandon a walk mid-tile; its promise is dropped with the old queue
      c.tx = c.seat[0]; c.ty = c.seat[1]; c.fx = c.tx + 0.5; c.fy = c.ty + 0.5; c.yaw = c.yawTo = Math.PI; c.state = 'idle'; c.after = null;
      this.bubble(id, null);
    },
    state(id, st) { const c = chars[id]; if (!c) return; if (c.state === 'walking') { c.after = st; return; } c.state = st; setState(c); },
    getState: id => chars[id]?.state,
    bubble(id, text, kind = 'say', ms = 3500) {
      const c = chars[id]; if (!c) return;
      if (c.bubble) { const old = c.bubble; c.bubble = null; old.classList.add('out'); setTimeout(() => old.remove(), 150); }
      if (text) {
        const s = String(text), b = document.createElement('div');
        b.className = `o3-bubble ${kind}`; b.textContent = s.length > 90 ? s.slice(0, 87) + '…' : s;
        c.tag.prepend(b); c.bubble = b;
        setTimeout(() => { if (c.bubble === b) { c.bubble = null; setState(c); } b.classList.add('out'); setTimeout(() => b.remove(), 220); }, ms);
      }
      setState(c);
    },
    glow(id) { if (screens[id]) screens[id].glow = 1; },
    floatUp(id, text) {
      const c = chars[id]; if (!c) return;
      const el = document.createElement('div'); el.className = 'o3-float'; el.textContent = text;
      const o = new CSS2DObject(el); o.center.set(0.5, 1); o.position.set(c.seat[0] + 0.5, 1.6, c.seat[1] - 0.6); scene.add(o);
      setTimeout(() => { scene.remove(o); el.remove(); }, 1700);
    },
    alarm(id) {
      const c = chars[id]; if (!c) return;
      const m = document.createElement('div'); m.className = 'o3-alarm'; m.textContent = '!'; c.tag.prepend(m);
      setTimeout(() => m.remove(), 3200);
      const r = ROOMS.find(r => r.key === c.p.room); if (!r) return;
      const f = roomFlash[r.key] ??= (() => {
        const p = new THREE.Mesh(new THREE.PlaneGeometry(r.w - 0.4, r.h - 0.4), new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
        p.rotation.x = -Math.PI / 2; p.position.set(r.x + r.w / 2, 0.02, r.y + r.h / 2); scene.add(p); return p;
      })();
      const t0 = now();
      fx.add(t => { const k = (t - t0) / 1300; f.material.opacity = k >= 1 ? 0 : Math.abs(Math.sin(k * Math.PI * 3)) * 0.35; return k < 1; });
    },
    ring(id, color = 0x22c55e) {
      const c = chars[id]; if (!c) return;
      const m = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.38, 40), new THREE.MeshBasicMaterial({ color, transparent: true, toneMapped: false, side: THREE.DoubleSide }));
      m.rotation.x = -Math.PI / 2; m.position.set(c.fx, 0.03, c.fy); scene.add(m);
      addTween(900, k => { m.scale.setScalar(1 + (1 - (1 - k) ** 3) * 3); m.material.opacity = 1 - k; })[1]
        .then(() => { scene.remove(m); m.geometry.dispose(); m.material.dispose(); });
    },
    confScreen(on) { confWant = on ? 1 : 0; },
    select(id) {
      selId = id;
      for (const c of Object.values(chars)) c.name.classList.toggle('sel', c.p.id === id);
      if (walking) return;                                                              // walk mode keeps the camera on you
      if (id) { const c = chars[id]; flyTo(new THREE.Vector3(c.fx, 0.9, c.fy), 9); } // into their cabin
      else overview();                                                                  // back to the whole office
    },
    // Follow the action only when the user is already zoomed in; throttled so parallel work doesn't whip the camera.
    focus(id, force) {
      const c = chars[id], dist = camera.position.distanceTo(controls.target);
      if (!c || fly || walking || (!force && (selId || now() - lastFocus < 1500 || dist > 30))) return; // a selected person keeps the camera
      lastFocus = now(); flyTo(new THREE.Vector3(c.fx, 0.9, c.fy), dist);
    },
    confetti() { if (!REDUCE) confettiBurst(); },
    emote(id, e) { // an emoji pops over their head and they hop
      const c = chars[id]; if (!c) return;
      const el = document.createElement('div'); el.className = 'o3-emote'; el.textContent = e;
      const o = new CSS2DObject(el); o.position.y = 2.1; c.rig.g.add(o); c.hop = now();
      setTimeout(() => { c.rig.g.remove(o); el.remove(); }, 1600);
    },
    link(from, to, color = 0xa78bfa) { // handoff: an arc is drawn desk to desk and a file flies along it
      const a = chars[from], b = chars[to]; if (!a || !b || from === to) return;
      const p0 = new THREE.Vector3(a.seat[0] + 0.5, 1.6, a.seat[1] - 0.6), p2 = new THREE.Vector3(b.seat[0] + 0.5, 1.6, b.seat[1] - 0.6);
      const mid = p0.clone().lerp(p2, 0.5); mid.y += 1.5 + p0.distanceTo(p2) * 0.18;
      const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2), geo = new THREE.TubeGeometry(curve, 40, 0.06, 6);
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, toneMapped: false, fog: false });
      const tube = new THREE.Mesh(geo, mat), doc = new THREE.Mesh(fileG, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false }));
      scene.add(tube, doc);
      const total = geo.index.count;
      addTween(REDUCE ? 1 : 2600, k => {
        geo.setDrawRange(0, Math.ceil(total * Math.min(1, k / 0.35) / 6) * 6); // drawn on, not faded in
        doc.position.copy(curve.getPoint(Math.min(1, Math.max(0, (k - 0.15) / 0.5)))); doc.rotation.y = k * 10;
        mat.opacity = k < 0.8 ? 0.9 : (1 - k) * 4.5; doc.visible = k < 0.7;
      })[1].then(() => { scene.remove(tube, doc); geo.dispose(); mat.dispose(); doc.material.dispose(); });
    },
    time(k) { todWant = Math.max(0, Math.min(1, k)); }, // 0 = morning, 1 = dusk
  };
  return api;
}
