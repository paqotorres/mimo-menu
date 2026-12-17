/**
 * Escena 3D del recorrido: empieza como plano visto desde arriba (solo líneas)
 * y, conforme haces scroll, la cámara se inclina y las paredes y muebles se levantan.
 * Al final las zonas se pueden elegir (hover / tap) y abren el visor de fotos (#zona).
 *
 * Coordenadas: se dibuja con las mismas medidas del plano 2D (px, 1000 × 648),
 * y X()/Z() las convierten a unidades 3D (50 px = 1 unidad).
 */
import * as THREE from 'three';

export type ZoneId = 'estudio' | 'vestidores' | 'barra';

const PX = 50;
const CX = 500;
const CY = 419;
const X = (px: number) => (px - CX) / PX;
const Z = (py: number) => (py - CY) / PX;

const FLOOR_H = 0.06;
const WALL_H = 1.35;
const WALL_T = 0.2;

const C = {
  ink: 0x1c1e15,
  wall: 0xf3f0e6,
  green: 0xb1b778,
  greenDark: 0x6f7549,
  wood: 0x8c5d36,
  woodLight: 0x9a5b2e,
  dark: 0x2b2d25,
  white: 0xffffff,
  glass: 0x9dc3cb,
  mirror: 0xd6e4e6,
  pink: 0xe6a3bb,
  steel: 0xb9bcb4,
  plinth: 0x2e3026,
  street: 0x25271e,
  sidewalk: 0x55584a,
};

type Kind = 'floor' | 'wall' | 'furn';
type Item = {
  group: THREE.Group;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  lines?: THREE.LineSegments;
  lineMat?: THREE.LineBasicMaterial;
  kind: Kind;
  y0: number;
  d: number; // 0..1 retraso en la animación de levantarse
  alpha: number;
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const seg = (p: number, a: number, b: number) => clamp01((p - a) / (b - a));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/* ---------- Texturas de piso ---------- */
function plankTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  const rowH = 32;
  for (let y = 0; y < 512; y += rowH) {
    let x = -Math.random() * 200;
    while (x < 512) {
      const len = 140 + Math.random() * 160;
      const l = 52 + Math.random() * 8;
      g.fillStyle = `hsl(28 9% ${l}%)`;
      g.fillRect(x, y, len, rowH);
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.fillRect(x, y, 1.5, rowH);
      x += len;
    }
    g.fillStyle = 'rgba(0,0,0,0.22)';
    g.fillRect(0, y, 512, 1.5);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function tileTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#EFEBDF';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      g.fillStyle = `rgba(0,0,0,${0.01 + Math.random() * 0.025})`;
      g.fillRect(i * 64, j * 64, 64, 64);
    }
  g.fillStyle = '#D9D3BF';
  for (let i = 0; i <= 256; i += 64) {
    g.fillRect(i - 1, 0, 2, 256);
    g.fillRect(0, i - 1, 256, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function logoTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#F3F0E6';
  g.fillRect(0, 0, 512, 128);
  g.fillStyle = '#1C1E15';
  g.font = 'italic 600 78px Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('mimo', 256, 58);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function initTour(opts: {
  host: HTMLElement;
  section: HTMLElement;
  labels: Record<ZoneId, HTMLElement>;
  entrance?: HTMLElement;
  onProgress?: (p: number) => void;
  onPick: (zone: ZoneId) => void;
  isPaused?: () => boolean;
}) {
  const { host, section, labels } = opts;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Renderer / escena ---------- */
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 400);

  scene.add(new THREE.HemisphereLight(0xfffdf4, 0x3b3e2c, 1.35));
  const sun = new THREE.DirectionalLight(0xfff3dc, 2.1);
  sun.position.set(-9, 20, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -15;
  sun.shadow.camera.right = 15;
  sun.shadow.camera.top = 15;
  sun.shadow.camera.bottom = -15;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);

  // Cuadrícula tipo plano
  const grid = new THREE.GridHelper(80, 80, 0x3a3d2c, 0x2c2e23);
  (grid.material as THREE.Material).transparent = true;
  (grid.material as THREE.Material).opacity = 0.9;
  grid.position.y = -0.02;
  scene.add(grid);

  const shadowCatcher = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80),
    new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.35 })
  );
  shadowCatcher.rotation.x = -Math.PI / 2;
  shadowCatcher.position.y = -0.01;
  shadowCatcher.receiveShadow = true;
  scene.add(shadowCatcher);

  const BLUE = new THREE.Color(0xd4d9a6);
  const DARK = new THREE.Color(0x23251b);
  const items: Item[] = [];

  function addItem(
    geo: THREE.BufferGeometry,
    pos: { x: number; z: number; y0?: number; ry?: number },
    color: number,
    kind: Kind,
    o: { d?: number; alpha?: number; map?: THREE.Texture; edges?: boolean; rough?: number; metal?: number; emissive?: number } = {}
  ) {
    const mat = new THREE.MeshStandardMaterial({
      color,
      map: o.map ?? null,
      roughness: o.rough ?? 0.85,
      metalness: o.metal ?? 0,
      transparent: true,
      opacity: 0,
      emissive: o.emissive ?? 0x000000,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = kind !== 'floor';
    mesh.receiveShadow = true;
    const group = new THREE.Group();
    group.position.set(pos.x, 0, pos.z);
    if (pos.ry) group.rotation.y = pos.ry;
    group.add(mesh);
    let lines: THREE.LineSegments | undefined;
    let lineMat: THREE.LineBasicMaterial | undefined;
    if (o.edges !== false) {
      lineMat = new THREE.LineBasicMaterial({ color: BLUE.clone(), transparent: true, opacity: 0.9 });
      lines = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 35), lineMat);
      group.add(lines);
    }
    scene.add(group);
    const it: Item = { group, mesh, mat, lines, lineMat, kind, y0: pos.y0 ?? (kind === "floor" ? 0 : FLOOR_H), d: o.d ?? 0, alpha: o.alpha ?? 1 };
    items.push(it);
    return it;
  }

  /** Caja por esquinas del plano (px). h en unidades, y0 = altura de la base sobre el piso. */
  function box(x1: number, y1: number, x2: number, y2: number, h: number, color: number, kind: Kind = 'furn', o: Parameters<typeof addItem>[4] & { y0?: number } = {}) {
    const w = Math.abs(x2 - x1) / PX;
    const d = Math.abs(y2 - y1) / PX;
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.translate(0, h / 2, 0);
    const delay = o.d ?? clamp01((648 - (y1 + y2) / 2) / 458);
    return addItem(geo, { x: X((x1 + x2) / 2), z: Z((y1 + y2) / 2), y0: o.y0 }, color, kind, { ...o, d: delay });
  }
  function cyl(cx: number, cy: number, r: number, h: number, color: number, o: Parameters<typeof addItem>[4] & { y0?: number } = {}) {
    const geo = new THREE.CylinderGeometry(r, r, h, 28);
    geo.translate(0, h / 2, 0);
    return addItem(geo, { x: X(cx), z: Z(cy), y0: o.y0 }, color, 'furn', { ...o, d: o.d ?? clamp01((648 - cy) / 458) });
  }
  function wall(x1: number, y1: number, x2: number, y2: number, o: { h?: number; color?: number; t?: number } = {}) {
    const t = (o.t ?? WALL_T) * PX;
    const h = o.h ?? WALL_H;
    if (x1 === x2) box(x1 - t / 2, y1 - t / 2, x1 + t / 2, y2 + t / 2, h, o.color ?? C.wall, 'wall');
    else box(x1 - t / 2, y1 - t / 2, x2 + t / 2, y1 + t / 2, h, o.color ?? C.wall, 'wall');
  }

  /* ---------- Base, terraza (segundo piso), pisos ---------- */
  // Edificio: x 40–960, y 190–648 (px del plano). Al frente: terraza con barandal.
  box(28, 178, 972, 660, 0.1, C.plinth, 'floor', { y0: -0.1 });
  box(0, 660, 1000, 740, 0.05, 0xd9d4c4, 'floor', { rough: 0.7 });
  for (let x = 0; x <= 1000; x += 62) box(x, 732, x + 5, 738, 0.92, 0xf4f4ef, 'furn', { d: 0 });
  box(0, 731, 1000, 739, 0.05, 0xf4f4ef, 'furn', { y0: FLOOR_H + 0.92, d: 0 });
  box(0, 732, 1000, 738, 0.035, 0xf4f4ef, 'furn', { y0: FLOOR_H + 0.45, d: 0, edges: false });

  const plank = plankTexture();
  const tile = tileTexture();
  const studioMap = plank.clone();
  studioMap.repeat.set(10 / 2, 9.16 / 2);
  studioMap.needsUpdate = true;
  box(40, 190, 540, 648, FLOOR_H, 0xffffff, 'floor', { map: studioMap, rough: 0.7 });
  const tileMap = tile.clone();
  tileMap.repeat.set(8.4 / 1.6, 9.16 / 1.6);
  tileMap.needsUpdate = true;
  box(540, 190, 960, 648, FLOOR_H, 0xffffff, 'floor', { map: tileMap, rough: 0.6 });

  /* ---------- Muros ---------- */
  wall(40, 190, 960, 190);
  wall(40, 190, 40, 648);
  wall(960, 190, 960, 648);
  // Frente: el estudio no da a la terraza; la barra sí (fachada verde)
  // Los muros se tocan sin encimarse (si se enciman, parpadean entre colores)
  wall(40, 648, 530, 648);
  wall(540, 648, 580, 648, { color: C.green });
  box(585, 645, 635, 651, WALL_H, C.glass, 'wall', { alpha: 0.22, rough: 0.1 }); // puerta de vidrio
  wall(640, 648, 680, 648, { color: C.green });
  for (const [a, b] of [
    [685, 750],
    [758, 828],
    [836, 935],
  ])
    box(a, 645, b, 651, WALL_H, C.glass, 'wall', { alpha: 0.32, rough: 0.1 });
  for (const x of [754, 832]) box(x - 4, 645, x + 4, 651, WALL_H, C.green, 'wall');
  wall(940, 648, 950, 648, { color: C.green });
  // Interiores: estudio | pasillo, pasillo | barra (con arco), baño
  wall(540, 190, 540, 240);
  wall(540, 300, 540, 636);
  wall(540, 340, 562, 340);
  wall(624, 340, 960, 340);
  box(562, 336, 624, 344, 0.3, C.wall, 'wall', { y0: FLOOR_H + 1.05 });
  wall(900, 190, 900, 250, { t: 0.14 });
  wall(900, 300, 900, 340, { t: 0.14 });

  /* ---------- Estudio ---------- */
  const F = FLOOR_H;
  // Espejo corrido (lado de la terraza)
  box(60, 640, 520, 646, 1.0, C.mirror, 'furn', { y0: F + 0.12, rough: 0.15 });
  // Espejos de arco (pared del fondo)
  for (const cx of [130, 230, 330, 430]) {
    const s = new THREE.Shape();
    const w = 0.55, h = 1.15;
    s.moveTo(-w / 2, 0);
    s.lineTo(w / 2, 0);
    s.lineTo(w / 2, h - w / 2);
    s.absarc(0, h - w / 2, w / 2, 0, Math.PI, false);
    s.lineTo(-w / 2, 0);
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: false });
    addItem(geo, { x: X(cx), z: Z(195), y0: F + 0.04 }, C.mirror, 'furn', { d: 0.85, rough: 0.15 });
  }
  box(277, 194, 283, 206, 0.05, C.dark, 'furn', { y0: F + 1.12, d: 0.9 }); // anclaje de suspensión
  // Minisplits arriba, entre los espejos de arco
  for (const cx of [180, 380]) {
    box(cx - 22, 192, cx + 22, 204, 0.2, 0xf4f4f0, 'furn', { y0: F + 1.0, d: 0.9 });
    box(cx - 20, 203, cx + 20, 205, 0.03, 0x9a9b94, 'furn', { y0: F + 1.03, d: 0.9 });
  }
  // Sonido profesional: bocinas en las esquinas
  box(524, 200, 534, 212, 0.3, C.dark, 'furn', { y0: F + 0.95, d: 0.9 });
  box(524, 622, 534, 634, 0.3, C.dark, 'furn', { y0: F + 0.95, d: 0.9 });
  // Pared del logo (izquierda): logo, pelotas al centro, rodillos y aros a un lado, bocina
  const logo = new THREE.PlaneGeometry(1.5, 0.375);
  logo.rotateY(Math.PI / 2);
  logo.translate(0, 0.1875, 0);
  addItem(logo, { x: X(45.8), z: Z(408), y0: F + 1.0 }, 0xffffff, 'furn', { map: logoTexture(), edges: false, d: 1 });
  box(46, 470, 60, 488, 0.32, C.dark, 'furn', { y0: F + 0.78, d: 0.9 }); // bocina
  box(46, 612, 56, 626, 0.3, C.dark, 'furn', { y0: F + 0.95, d: 0.9 }); // bocina
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) {
      const geo = new THREE.SphereGeometry(0.1, 20, 14);
      geo.translate(0, 0.1, 0);
      addItem(geo, { x: X(52), z: Z(420 + c * 18), y0: F + 0.48 + r * 0.2 }, C.pink, 'furn', { d: 0.9 + c * 0.02, edges: false, rough: 0.5 });
    }
  for (let s = 0; s < 2; s++)
    for (let r = 0; r < 4; r++) {
      const geo = new THREE.CylinderGeometry(0.07, 0.07, 0.42, 16);
      geo.rotateX(Math.PI / 2);
      geo.translate(0, 0.07, 0);
      addItem(geo, { x: X(54), z: Z(372 + s * 22), y0: F + 0.62 + r * 0.14 }, C.dark, 'furn', { d: 0.92, edges: false });
    }
  for (let i = 0; i < 3; i++) {
    const geo = new THREE.TorusGeometry(0.12, 0.022, 10, 28);
    geo.rotateY(Math.PI / 2);
    geo.translate(0, 0.12, 0);
    addItem(geo, { x: X(49), z: Z(366 + i * 16), y0: F + 0.3 }, C.dark, 'furn', { d: 0.95, edges: false });
  }
  box(48, 412, 62, 470, 0.36, C.wood, 'furn', { d: 0.88 });
  box(50, 418, 60, 432, 0.08, 0x3d4a7a, 'furn', { y0: F + 0.36, d: 0.9, edges: false });
  box(50, 446, 60, 462, 0.1, C.dark, 'furn', { y0: F + 0.36, d: 0.9, edges: false });
  // Pared de la puerta: racks de equipo y bancas
  box(504, 196, 532, 214, 1.1, C.dark);
  box(504, 218, 532, 236, 1.1, C.dark);
  box(518, 320, 532, 390, 0.36, C.wood);
  box(518, 420, 532, 490, 0.36, C.wood);

  /* ---------- Pasillo, vestidor, lockers, lavabo y baño ---------- */
  wall(600, 196, 600, 262, { h: 1.3, color: C.green, t: 0.08 });
  // Vestidor: cerrado hacia el pasillo; la abertura con cortina da hacia los lockers
  wall(600, 262, 680, 262, { h: 1.3, color: C.green, t: 0.08 });
  box(677, 196, 683, 224, 1.2, 0x4a4b45, "furn", { y0: F + 0.06, d: 0.6 });
  box(612, 204, 626, 218, 0.55, C.dark, 'furn', { d: 0.6 });
  box(624, 196, 660, 199, 0.95, C.mirror, 'furn', { y0: F + 0.15, d: 0.6 });
  box(690, 196, 760, 212, 0.36, C.wood);
  for (let i = 0; i < 4; i++) box(770 + i * 22, 194, 790 + i * 22, 220, 1.2, C.dark, 'furn', { d: 0.7 + i * 0.02 });
  box(866, 196, 894, 216, 0.65, 0xffffff);
  box(700, 324, 760, 336, 0.36, C.wood);
  box(820, 324, 880, 336, 0.36, C.wood);
  box(899, 250, 903, 300, 1.2, 0xf8f6ef, 'furn', { d: 0.7 }); // puerta del baño
  box(920, 194, 950, 206, 0.55, 0xffffff);
  cyl(935, 226, 0.22, 0.32, 0xffffff, { d: 0.8 });

  /* ---------- Barra & café ---------- */
  box(544, 380, 551, 540, 1.3, C.green, 'furn');
  box(556, 392, 580, 528, 0.06, C.wood, 'furn', { y0: F + 0.86 });
  box(562, 400, 574, 520, 0.86, C.dark);
  for (let i = 0; i < 4; i++) cyl(598, 412 + i * 34, 0.13, 0.62, C.dark);
  // Barra: isla recta con punta redondeada (paralela a la pared del logo) + contrabarra en la pared
  function counter(x1: number, x2: number, y1: number, y2: number, h: number, color: number, y0: number, d: number, edges = true) {
    const s = new THREE.Shape();
    const p = (px: number, py: number) => [X(px), -Z(py)] as const;
    const r = (y2 - y1) / 2;
    s.moveTo(...p(x1 + r, y1));
    s.lineTo(...p(x2, y1));
    s.lineTo(...p(x2, y2));
    s.lineTo(...p(x1 + r, y2));
    const [cx, cy] = p(x1 + r, (y1 + y2) / 2);
    s.absarc(cx, cy, r / PX, (3 * Math.PI) / 2, Math.PI / 2, true);
    const geo = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 20 });
    geo.rotateX(-Math.PI / 2);
    addItem(geo, { x: 0, z: 0, y0 }, color, 'furn', { d, edges });
  }
  counter(650, 910, 346, 372, 0.8, C.green, F, 0.45);
  counter(647, 910, 345, 374, 0.06, 0xfdfcf7, F + 0.8, 0.47, false);
  counter(700, 905, 418, 454, 0.88, C.green, F, 0.4);
  counter(696, 905, 416, 456, 0.07, 0xfdfcf7, F + 0.88, 0.42, false);
  // Máquinas, vitrina
  box(672, 350, 690, 366, 0.3, C.dark, 'furn', { y0: F + 0.86, d: 0.47 });
  box(760, 420, 790, 448, 0.3, C.steel, 'furn', { y0: F + 0.95, metal: 0.4, rough: 0.35, d: 0.45 });
  box(800, 424, 812, 440, 0.26, C.dark, 'furn', { y0: F + 0.95, d: 0.45 });
  box(820, 420, 846, 448, 0.26, C.steel, 'furn', { y0: F + 0.95, metal: 0.4, rough: 0.35, d: 0.45 });
  box(860, 420, 900, 452, 0.42, 0x7f9ea4, 'furn', { y0: F + 0.95, alpha: 0.55, rough: 0.1, d: 0.45 });
  // Pared derecha: puerta blanca detrás de la barra y pared verde con nicho junto a las mesas
  box(953, 352, 957, 396, 1.2, 0xffffff, 'furn', { d: 0.5 });
  box(951, 470, 957, 645, 1.3, C.green, 'furn', { d: 0.3 });
  box(948, 528, 951, 572, 1.0, 0xe9e5d8, 'furn', { d: 0.32, edges: false });

  // Mesas: cubierta de madera, patas negras; sillas negras con patas de madera
  const LEG = 0xc9a574;
  function table(x1: number, y1: number, x2: number, y2: number) {
    box(x1, y1, x2, y2, 0.05, C.woodLight, 'furn', { y0: F + 0.74 });
    for (const [lx, ly] of [
      [x1 + 3, y1 + 3],
      [x2 - 6, y1 + 3],
      [x1 + 3, y2 - 6],
      [x2 - 6, y2 - 6],
    ])
      box(lx, ly, lx + 3, ly + 3, 0.74, C.dark, 'furn', { edges: false });
  }
  /** Silla; back = lado del respaldo. */
  function chair(cx: number, cy: number, back: 'n' | 's' | 'e' | 'w') {
    const r = 10;
    box(cx - r, cy - r, cx + r, cy + r, 0.05, C.dark, 'furn', { y0: F + 0.42 });
    for (const [lx, ly] of [
      [cx - r + 1, cy - r + 1],
      [cx + r - 4, cy - r + 1],
      [cx - r + 1, cy + r - 4],
      [cx + r - 4, cy + r - 4],
    ])
      box(lx, ly, lx + 3, ly + 3, 0.42, LEG, 'furn', { edges: false });
    const b = {
      n: [cx - r, cy - r - 2, cx + r, cy - r + 2],
      s: [cx - r, cy + r - 2, cx + r, cy + r + 2],
      e: [cx + r - 2, cy - r, cx + r + 2, cy + r],
      w: [cx - r - 2, cy - r, cx - r + 2, cy + r],
    }[back];
    box(b[0], b[1], b[2], b[3], 0.38, C.dark, 'furn', { y0: F + 0.47 });
  }
  // Solo dos mesas cuadradas, frente a la barra junto al ventanal
  for (const x of [740, 820]) {
    // en fila frente a la barra, centradas con ella (la isla va de x 700 a 905)
    table(x, 552, x + 42, 594);
    chair(x + 21, 532, 'n');
    chair(x + 21, 614, 's');
  }
  // Planta junto a la puerta
  cyl(562, 626, 0.16, 0.36, C.dark);
  {
    const geo = new THREE.SphereGeometry(0.24, 18, 14);
    geo.translate(0, 0.24, 0);
    addItem(geo, { x: X(562), z: Z(626), y0: F + 0.34 }, 0x5e7a3b, 'furn', { d: 0.05, edges: false });
  }

  /* ---------- Zonas: resaltado + detección ---------- */
  const zoneRects: Record<ZoneId, [number, number, number, number]> = {
    estudio: [45, 195, 535, 643],
    vestidores: [545, 195, 955, 335],
    barra: [545, 345, 955, 643],
  };
  const zoneHL = {} as Record<ZoneId, THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>>;
  const zoneHit: THREE.Mesh[] = [];
  for (const id of Object.keys(zoneRects) as ZoneId[]) {
    const [x1, y1, x2, y2] = zoneRects[id];
    const w = (x2 - x1) / PX, d = (y2 - y1) / PX;
    const hl = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.01, d),
      new THREE.MeshBasicMaterial({ color: C.green, transparent: true, opacity: 0, depthWrite: false })
    );
    hl.position.set(X((x1 + x2) / 2), FLOOR_H + 0.012, Z((y1 + y2) / 2));
    scene.add(hl);
    zoneHL[id] = hl;
    const hit = new THREE.Mesh(new THREE.BoxGeometry(w, 1.4, d), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.set(hl.position.x, 0.7, hl.position.z);
    hit.userData.zone = id;
    scene.add(hit);
    zoneHit.push(hit);
  }
  const labelAnchor: Record<ZoneId, THREE.Vector3> = {
    // Estudio y barra: punto en el piso. Vestidores es angosto y queda detrás de muros:
    // su punto va a la altura del tope de los muros para que se vea sobre la zona correcta.
    estudio: new THREE.Vector3(X(290), FLOOR_H + 0.02, Z(420)),
    vestidores: new THREE.Vector3(X(770), WALL_H + 0.05, Z(275)),
    barra: new THREE.Vector3(X(770), FLOOR_H + 0.02, Z(520)),
  };
  // Texto del plano: centrado en el piso de cada zona
  const planAnchor: Record<ZoneId, THREE.Vector3> = {
    estudio: new THREE.Vector3(X(290), FLOOR_H, Z(419)),
    vestidores: new THREE.Vector3(X(750), FLOOR_H, Z(265)),
    barra: new THREE.Vector3(X(750), FLOOR_H, Z(494)),
  };
  const entranceAnchor = new THREE.Vector3(X(610), 0, Z(700));

  /* ---------- Cámara ---------- */
  const target = new THREE.Vector3(0, 0, 0.8);
  let W = 1, H = 1, portrait = false, dist = 40;
  function resize() {
    W = host.clientWidth || 1;
    H = host.clientHeight || 1;
    portrait = W / H < 0.95;
    opts.section.classList.toggle('is-portrait', portrait);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const spanW = portrait ? 12.5 : 20.5; // lo que debe caber a lo ancho
    const spanH = portrait ? 20.5 : 12.5; // y a lo alto
    const usableH = portrait ? 0.56 : 0.56; // deja espacio para el texto de arriba
    dist = Math.max(spanH / usableH, spanW / camera.aspect) / (2 * tan);
    camera.setViewOffset(W, H, 0, -H * (portrait ? 0.11 : 0.15), W, H);
    camera.updateProjectionMatrix();
    needsRender = true;
  }

  /* ---------- Estado / progreso ---------- */
  let progress = reduce ? 1 : 0;
  let shown = progress;
  let hovered: ZoneId | null = null;
  let mouseX = 0, mouseXs = 0;
  let needsRender = true;
  let picking = false;

  function readScroll() {
    const r = section.getBoundingClientRect();
    const total = r.height - innerHeight;
    progress = reduce ? 1 : total > 0 ? clamp01(-r.top / total) : 1;
  }

  const v = new THREE.Vector3();
  function update(p: number) {
    // Cámara: de cenital a vista 3/4
    const camT = ease(seg(p, 0.06, 0.5));
    const phi = lerp(0.0015, 0.95, camT);
    const theta0 = portrait ? Math.PI / 2 : 0; // celular: plano vertical
    const theta = theta0 + lerp(0, portrait ? 0.42 : -0.5, camT) + mouseXs * 0.08 * seg(p, 0.85, 1);
    const r = dist * lerp(1, 0.97, camT); // en 3/4 el edificio ocupa más: alejar un poco
    camera.position.set(
      target.x + r * Math.sin(phi) * Math.sin(theta),
      target.y + r * Math.cos(phi),
      target.z + r * Math.sin(phi) * Math.cos(theta)
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(target);

    const floorT = ease(seg(p, 0.16, 0.42));
    const wallT = ease(seg(p, 0.26, 0.54));
    for (const it of items) {
      let k = 1, solid = 1;
      if (it.kind === 'floor') {
        k = 1;
        solid = floorT;
      } else if (it.kind === 'wall') {
        k = wallT;
        solid = Math.min(1, wallT * 1.8);
      } else {
        const a = 0.42 + it.d * 0.3;
        k = ease(seg(p, a, a + 0.14));
        solid = Math.min(1, k * 1.8);
      }
      const s = Math.max(k, 0.0005);
      it.group.scale.y = s;
      it.group.position.y = it.kind === "floor" ? it.y0 : FLOOR_H + (it.y0 - FLOOR_H) * k;
      const op = solid * it.alpha;
      it.mat.opacity = op;
      const transparent = op < 0.999;
      if (it.mat.transparent !== transparent) {
        it.mat.transparent = transparent;
        it.mat.needsUpdate = true;
      }
      it.mat.depthWrite = op > 0.5;
      it.mesh.visible = op > 0.004;
      it.mesh.castShadow = it.kind !== 'floor' && op > 0.6 && it.alpha > 0.9;
      if (it.lineMat) {
        it.lineMat.opacity = lerp(0.9, it.kind === 'floor' ? 0.1 : 0.18, solid);
        it.lineMat.color.lerpColors(BLUE, DARK, solid);
      }
    }
    (grid.material as THREE.Material).opacity = lerp(0.9, 0.55, camT);

    // Zonas
    const pickT = seg(p, 0.84, 0.95);
    picking = pickT > 0.5;
    for (const id of Object.keys(zoneHL) as ZoneId[]) {
      const m = zoneHL[id].material;
      const targetOp = picking && hovered === id ? 0.35 : 0;
      m.opacity += (targetOp - m.opacity) * 0.2;
    }
    renderer.domElement.style.cursor = picking && hovered ? 'pointer' : '';

    // Etiquetas HTML
    const planT = 1 - seg(p, 0.2, 0.3);
    for (const id of Object.keys(labels) as ZoneId[]) {
      const el = labels[id];
      const a = labelAnchor[id];
      v.copy(a).project(camera);
      const x = (v.x * 0.5 + 0.5) * W;
      const y = (-v.y * 0.5 + 0.5) * H;
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      v.copy(planAnchor[id]).project(camera);
      el.style.setProperty('--px', ((v.x * 0.5 + 0.5) * W - x).toFixed(1) + 'px');
      el.style.setProperty('--py', ((-v.y * 0.5 + 0.5) * H - y).toFixed(1) + 'px');
      el.style.setProperty('--plan', planT.toFixed(3));
      el.style.setProperty('--pick', pickT.toFixed(3));
      el.classList.toggle('is-pick', picking);
      el.classList.toggle('is-hot', picking && hovered === id);
    }
    if (opts.entrance) {
      v.copy(entranceAnchor).project(camera);
      opts.entrance.style.transform = `translate(${((v.x * 0.5 + 0.5) * W).toFixed(1)}px, ${((-v.y * 0.5 + 0.5) * H).toFixed(1)}px) translate(-50%, -50%)`;
      // Se oculta cuando aparecen las etiquetas de zona, para no encimarse con "Barra"
      opts.entrance.style.opacity = (1 - pickT).toFixed(3);
    }
  }

  /* ---------- Interacción ---------- */
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pick(e: PointerEvent | MouseEvent): ZoneId | null {
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(zoneHit, false)[0];
    return hit ? (hit.object.userData.zone as ZoneId) : null;
  }
  renderer.domElement.addEventListener('pointermove', (e) => {
    mouseX = (e.clientX / innerWidth) * 2 - 1;
    if (!picking || e.pointerType === 'touch') return;
    const z = pick(e);
    if (z !== hovered) hovered = z;
  });
  renderer.domElement.addEventListener('pointerleave', () => { hovered = null; });
  renderer.domElement.addEventListener('click', (e) => {
    if (!picking) return;
    const z = pick(e);
    if (z) opts.onPick(z);
  });
  for (const id of Object.keys(labels) as ZoneId[]) {
    const el = labels[id];
    el.addEventListener('mouseenter', () => { hovered = id; });
    el.addEventListener('mouseleave', () => { if (hovered === id) hovered = null; });
  }

  /* ---------- Loop ---------- */
  let visible = true;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(host);
  addEventListener('resize', resize);
  addEventListener('scroll', readScroll, { passive: true });
  resize();
  readScroll();
  shown = progress;

  let lastP = -1;
  let settle = 60;
  let lastHover: ZoneId | null = null;
  function frame() {
    requestAnimationFrame(frame);
    if (!visible || document.hidden || opts.isPaused?.()) return;
    readScroll();
    shown += (progress - shown) * (reduce ? 1 : 0.12);
    if (Math.abs(progress - shown) < 0.0004) shown = progress;
    mouseXs += (mouseX - mouseXs) * 0.05;
    const moving = shown !== progress || Math.abs(mouseX - mouseXs) > 0.002 || hovered !== lastHover;
    if (moving || needsRender) settle = 40;
    lastHover = hovered;
    if (settle-- <= 0) return; // nada cambia: no redibujar
    update(shown);
    renderer.render(scene, camera);
    if (Math.abs(shown - lastP) > 0.001) {
      lastP = shown;
      opts.onProgress?.(shown);
    }
    needsRender = false;
  }
  update(shown);
  opts.onProgress?.(shown);
  requestAnimationFrame(frame);

  return {
    setHover(z: ZoneId | null) { hovered = z; },
    /** Lleva la página al final del scroll del plano y lo muestra ya armado (sin animación). */
    snapToEnd() {
      const end = section.offsetTop + section.offsetHeight - innerHeight;
      if (scrollY < end - 2) {
        const root = document.documentElement;
        const prev = root.style.scrollBehavior;
        root.style.scrollBehavior = 'auto'; // global.css usa scroll suave
        scrollTo(0, end);
        root.style.scrollBehavior = prev;
      }
      readScroll();
      shown = progress;
      settle = 60;
    },
  };
}
