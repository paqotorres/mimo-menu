/**
 * Explorador 3D de Mimo (pantalla completa), a escala real:
 *  - "aerea": maqueta que se gira (arrastrar) y se acerca (rueda / pellizco), con etiquetas por área.
 *  - "recorrido": primera persona a 1.6 m. Toca el piso para caminar (rodea muebles y cruza puertas),
 *    arrastra para mirar, flechas / WASD / joystick. Los aros en el piso marcan dónde se tomó cada foto real.
 *
 * Mismas coordenadas que el plano 2D (px, 1000 × 648): X()/Z() convierten a metros (50 px = 1 m).
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type ZoneId = 'estudio' | 'vestidores' | 'barra';
export type Mode = 'aerea' | 'recorrido';
export type Spot = { zone: ZoneId; vista: number; x: number; y: number; titulo: string };

const PX = 50;
const X = (px: number) => (px - 500) / PX;
const Z = (py: number) => (py - 419) / PX;
const WALL_H = 3.4;
const EYE = 1.6;
const AERIAL_WALLS = 0.42; // en vista aérea los muros se ven cortados (maqueta)

const C = {
  wall: 0xefe5d1, // crema suave
  green: 0xb6c98c,
  greenDeep: 0x95a96a,
  dark: 0x232420,
  black: 0x18191a,
  wood: 0x9a6a3e,
  woodTable: 0xa0622f,
  white: 0xfbfaf6,
  steel: 0xc4c7c2,
  pink: 0xf0a6c4,
  yellow: 0xe7c62e,
  plinth: 0x2e3026,
};

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const angDiff = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/* ---------- Texturas ---------- */
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
// Piso del estudio: duela gris (como en las fotos)
const plankTex = () =>
  canvasTex(1024, 1024, (g) => {
    const rowH = 64;
    for (let y = 0; y < 1024; y += rowH) {
      let x = -Math.random() * 400;
      while (x < 1024) {
        const len = 300 + Math.random() * 360;
        const l = 44 + Math.random() * 9;
        g.fillStyle = `hsl(30 5% ${l}%)`;
        g.fillRect(x, y, len, rowH);
        for (let k = 0; k < 6; k++) {
          g.fillStyle = `rgba(0,0,0,${Math.random() * 0.05})`;
          g.fillRect(x, y + Math.random() * rowH, len, 1 + Math.random() * 2);
        }
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(x, y, 2, rowH);
        x += len;
      }
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.fillRect(0, y, 1024, 2);
    }
  });
// Barra y pasillo: loseta crema 60 × 60
const tileTex = () =>
  canvasTex(512, 512, (g) => {
    g.fillStyle = '#ECE8DE';
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 2; i++)
      for (let j = 0; j < 2; j++) {
        g.fillStyle = `rgba(120,110,90,${0.02 + Math.random() * 0.04})`;
        g.fillRect(i * 256, j * 256, 256, 256);
      }
    g.fillStyle = '#CFC8B6';
    for (let i = 0; i <= 512; i += 256) {
      g.fillRect(i - 2, 0, 4, 512);
      g.fillRect(0, i - 2, 512, 4);
    }
  });
// Aplanado de muro: ruido muy sutil para que no se vea plástico
const plasterTex = () =>
  canvasTex(256, 256, (g) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
      const v = 236 + Math.floor(Math.random() * 20);
      g.fillStyle = `rgba(${v},${v},${v - 3},0.2)`;
      g.fillRect(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 4, 2 + Math.random() * 4);
    }
  });
// Lámina negra del techo (acanalada)
const deckTex = () =>
  canvasTex(256, 32, (g) => {
    g.fillStyle = '#2a2b29';
    g.fillRect(0, 0, 256, 32);
    for (let x = 0; x < 256; x += 32) {
      g.fillStyle = '#3a3b38';
      g.fillRect(x, 0, 6, 32);
      g.fillStyle = '#141513';
      g.fillRect(x + 14, 0, 10, 32);
    }
  });
// Cubierta de la barra: azulejo blanco de 33 cm (las UV de la barra van en metros)
const counterTileTex = () =>
  canvasTex(384, 384, (g) => {
    g.fillStyle = '#f7f5ef';
    g.fillRect(0, 0, 384, 384);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        g.fillStyle = `rgba(140,130,110,${(Math.random() * 0.05).toFixed(3)})`;
        g.fillRect(i * 128, j * 128, 128, 128);
      }
    g.fillStyle = '#d9d4c7';
    for (let i = 0; i <= 384; i += 128) {
      g.fillRect(i - 2, 0, 4, 384);
      g.fillRect(0, i - 2, 384, 4);
    }
  });
// Sombra de contacto (degradado oscuro → transparente) para la base de los muros
const contactTex = () =>
  canvasTex(8, 64, (g) => {
    const gr = g.createLinearGradient(0, 0, 0, 64);
    gr.addColorStop(0, 'rgba(0,0,0,0.55)');
    gr.addColorStop(0.35, 'rgba(0,0,0,0.18)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 8, 64);
  }, false);
// Cielo detrás del ventanal
const skyTex = () =>
  canvasTex(8, 256, (g) => {
    const gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#8fb6d9');
    gr.addColorStop(0.55, '#cfe0ea');
    gr.addColorStop(0.8, '#efe8dc');
    gr.addColorStop(1, '#d8d2c4');
    g.fillStyle = gr;
    g.fillRect(0, 0, 8, 256);
  }, false);
// Veta de madera
const woodTex = (base: string) =>
  canvasTex(512, 128, (g) => {
    g.fillStyle = base;
    g.fillRect(0, 0, 512, 128);
    for (let i = 0; i < 80; i++) {
      g.strokeStyle = `rgba(${i % 3 ? '50,25,8' : '255,220,170'},${(0.04 + Math.random() * 0.1).toFixed(3)})`;
      g.lineWidth = 0.6 + Math.random() * 2;
      g.beginPath();
      const y = Math.random() * 128, ph = Math.random() * 6;
      for (let x = 0; x <= 512; x += 16) g.lineTo(x, y + Math.sin(x * 0.012 + ph) * 3);
      g.stroke();
    }
  });
// Cortina translúcida
const curtainTex = () =>
  canvasTex(256, 8, (g) => {
    for (let x = 0; x < 256; x++) {
      const a = 0.55 + 0.25 * Math.sin(x * 0.35) + 0.1 * Math.sin(x * 1.3);
      g.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
      g.fillRect(x, 0, 1, 8);
    }
  });

/** Logo de Mimo en oscuro sobre transparente (a partir del PNG blanco). */
function logoTexture(onReady: () => void) {
  const c = document.createElement('canvas');
  c.width = 1108;
  c.height = 314;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const img = new Image();
  img.onload = () => {
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, c.width, c.height);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = '#1C1E15';
    g.fillRect(0, 0, c.width, c.height);
    t.needsUpdate = true;
    onReady();
  };
  img.src = '/mimo-logo-blanco.png';
  return t;
}

/* ---------- Mini heap para A* ---------- */
class Heap {
  private a: number[] = [];
  private f: Float32Array;
  constructor(f: Float32Array) { this.f = f; }
  get size() { return this.a.length; }
  push(i: number) {
    const a = this.a, f = this.f;
    a.push(i);
    let n = a.length - 1;
    while (n > 0) {
      const p = (n - 1) >> 1;
      if (f[a[p]] <= f[a[n]]) break;
      [a[p], a[n]] = [a[n], a[p]];
      n = p;
    }
  }
  pop() {
    const a = this.a, f = this.f;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let n = 0;
      for (;;) {
        const l = 2 * n + 1, r = l + 1;
        let m = n;
        if (l < a.length && f[a[l]] < f[a[m]]) m = l;
        if (r < a.length && f[a[r]] < f[a[m]]) m = r;
        if (m === n) break;
        [a[m], a[n]] = [a[n], a[m]];
        n = m;
      }
    }
    return top;
  }
}

export function createExplorer(opts: {
  host: HTMLElement;
  labels: Record<ZoneId, HTMLElement>;
  joystick?: HTMLElement;
  spots: Spot[];
  onZone?: (z: ZoneId | null) => void;
  onMode?: (m: Mode) => void;
  onSpot?: (s: Spot | null) => void;
  onPose?: (px: number, py: number, yaw: number) => void;
  onInteract?: () => void;
}) {
  const { labels } = opts;
  let host = opts.host;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(pointer: coarse)').matches;

  /* ---------- Renderer ---------- */
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  // Calidad adaptable: arranca ligera y, si la compu no alcanza ~38 cuadros por segundo, baja sola un escalón
  // (0: sombreado de contacto + resolución normal, 1: sin sombreado, 2: resolución menor). Se recuerda en la sesión.
  const QKEY = 'mimo3d-q';
  let qLevel = 0;
  try {
    qLevel = Math.min(2, Number(sessionStorage.getItem(QKEY)) || 0);
  } catch {}
  const PR_BY_Q = coarse ? [1.25, 1.1, 0.9] : [1.5, 1.2, 0.95];
  const prWalk = () => Math.min(devicePixelRatio, PR_BY_Q[qLevel]);
  const PR_CINE = Math.min(devicePixelRatio, 0.85);
  renderer.setPixelRatio(prWalk());
  // Solo se dibuja cuando algo cambia (cámara, cursor, texturas que terminan de cargar)
  let forceDraw = 3;
  const requestDraw = (n = 2) => (forceDraw = Math.max(forceDraw, n));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9;
  renderer.shadowMap.enabled = !coarse;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // La escena no se mueve: las sombras se calculan solo cuando cambia la vista (aérea ↔ recorrido), no en cada cuadro
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  host.appendChild(renderer.domElement);
  renderer.domElement.style.touchAction = 'none';

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.65;
  const BG_AERIAL = new THREE.Color(0x1c1e15);
  const BG_WALK = new THREE.Color(0xe6dfd2);
  scene.background = BG_AERIAL.clone();

  const camera = new THREE.PerspectiveCamera(36, 1, 0.05, 300);
  let composer: EffectComposer | null = null;
  let gtao: GTAOPass | null = null;
  if (!coarse) {
    try {
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      gtao = new GTAOPass(scene, camera, 512, 512);
      gtao.updateGtaoMaterial({ radius: 1.1, distanceExponent: 1.6, thickness: 1.6, scale: 1.6, samples: 10 });
      gtao.updatePdMaterial({ radius: 6, samples: 8 });
      gtao.blendIntensity = 1;
      composer.addPass(gtao);
      composer.addPass(new OutputPass());
    } catch {
      composer = null;
      gtao = null;
    }
  }

  scene.add(new THREE.HemisphereLight(0xfff0d8, 0x4a4336, 0.62));
  const sun = new THREE.DirectionalLight(0xffe4bf, 1.3);
  sun.position.set(-6, 16, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 9, bottom: -9 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  const lamp = (px: number, py: number, color: number, intensity: number, dist = 10) => {
    const l = new THREE.PointLight(color, intensity, dist, 1.6);
    l.position.set(X(px), 2.9, Z(py));
    scene.add(l);
  };
  lamp(780, 470, 0xffd9a8, 9);
  lamp(600, 560, 0xffd9a8, 6);
  lamp(290, 330, 0xffeedb, 10, 12);
  lamp(290, 540, 0xffeedb, 10, 12);
  lamp(760, 270, 0xffe6c8, 5, 8);

  const ground = new THREE.GridHelper(120, 120, 0x3a3d2c, 0x2c2e23);
  ground.position.y = -0.12;
  scene.add(ground);

  const PLASTER = plasterTex();
  PLASTER.repeat.set(0.8, 0.8);
  /* Texturas reales (Poly Haven, CC0): se cargan aparte y sustituyen a las dibujadas cuando llegan */
  const loadMgr = new THREE.LoadingManager();
  loadMgr.onProgress = () => requestDraw();
  const texLoader = new THREE.TextureLoader(loadMgr);
  const maxAniso = Math.min(8, renderer.capabilities?.getMaxAnisotropy?.() ?? 8);
  const prepTex = (t: THREE.Texture, rx: number, ry = rx, srgb = false) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = maxAniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  /** Carga difuso + normal + rugosidad de una textura real; llama apply cuando están los tres. */
  function realSet(name: string, apply: (diff: THREE.Texture, nor: THREE.Texture, rough: THREE.Texture) => void) {
    Promise.all(['diff', 'nor_gl', 'rough'].map((k) => texLoader.loadAsync(`/recorrido/tex/${name}_${k}.jpg`)))
      .then(([d, n, r]) => {
        apply(d, n, r);
        requestDraw();
      })
      .catch(() => {}); // sin red: se quedan las texturas dibujadas
  }
  const plasterNor = prepTex(texLoader.load('/recorrido/tex/aplanado_nor_gl.jpg'), 1 / 1.6);
  /** UV en metros para cajas: la textura conserva su tamaño real en muros largos o cortos. */
  function metersUV(geo: THREE.BufferGeometry) {
    const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
      if (ax >= ay && ax >= az) uv.setXY(i, p.getZ(i), p.getY(i));
      else if (ay >= az) uv.setXY(i, p.getX(i), p.getZ(i));
      else uv.setXY(i, p.getX(i), p.getY(i));
    }
    uv.needsUpdate = true;
  }
  /* ---------- Construcción ---------- */
  const groups = { base: new THREE.Group(), tall: new THREE.Group(), ceil: new THREE.Group() };
  scene.add(groups.base, groups.tall);
  groups.tall.add(groups.ceil);
  const pickables: THREE.Object3D[] = [];
  const solids: [number, number, number, number][] = []; // obstáculos en metros
  type Layer = keyof typeof groups;

  const mats = new Map<string, THREE.MeshStandardMaterial>();
  type MatOpts = { rough?: number; metal?: number; map?: THREE.Texture; opacity?: number; emissive?: number; ei?: number; side?: THREE.Side };
  function mat(color: number, o: MatOpts = {}) {
    const key = [color, o.rough, o.metal, o.map?.uuid, o.opacity, o.emissive, o.ei, o.side].join('|');
    let m = mats.get(key);
    if (!m) {
      const op = o.opacity ?? 1;
      m = new THREE.MeshStandardMaterial({
        color,
        roughness: o.rough ?? 0.85,
        metalness: o.metal ?? 0,
        map: o.map ?? null,
        transparent: op < 1,
        opacity: op,
        depthWrite: op >= 0.6,
        emissive: o.emissive ?? 0,
        emissiveIntensity: o.ei ?? 1,
        side: o.side ?? THREE.FrontSide,
      });
      if (o.map === PLASTER) {
        // relieve real de aplanado: el muro deja de verse como plástico
        m.normalMap = plasterNor;
        m.normalScale.set(0.55, 0.55);
        m.userData.mUV = true;
      }
      mats.set(key, m);
    }
    return m;
  }
  // Espejos con reflejo real (planar): se recalculan desde donde está la cámara, así que la escala siempre cuadra.
  // Van en la capa 1: la cámara principal los ve, pero los reflejos no ven otros espejos (sin recursión).
  const MIRROR_BACK = mat(0xb9bebe, { metal: 0.6, rough: 0.25 });
  const mirrorRes = () => (coarse ? 0.45 : 0.75) * (qLevel >= 2 ? 0.7 : 1);
  const reflectors: Reflector[] = [];
  camera.layers.enable(1);
  function mirror(geo: THREE.BufferGeometry, x: number, y: number, z: number, rotY = 0) {
    const r = new Reflector(geo, { clipBias: 0.003, textureWidth: 512, textureHeight: 512, color: 0x8c9191 });
    r.position.set(x, y, z);
    r.rotation.y = rotY;
    r.layers.set(1);
    groups.tall.add(r);
    reflectors.push(r);
    return r;
  }
  const GLASS = mat(0xcfe3e6, { rough: 0.05, opacity: 0.18 });

  function add(geo: THREE.BufferGeometry, m: THREE.Material, layer: Layer, x: number, y: number, z: number, pick = true) {
    if (m.userData.mUV && geo instanceof THREE.BoxGeometry) metersUV(geo);
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    const opaque = !(m as THREE.MeshStandardMaterial).transparent;
    mesh.castShadow = opaque && layer !== 'ceil';
    mesh.receiveShadow = true;
    groups[layer].add(mesh);
    if (pick && layer !== 'ceil') pickables.push(mesh);
    return mesh;
  }
  type BoxOpts = { y0?: number; layer?: Layer; solid?: boolean; pick?: boolean };
  /** Caja por esquinas del plano (px); h y y0 en metros. */
  function box(x1: number, y1: number, x2: number, y2: number, h: number, m: THREE.Material, o: BoxOpts = {}) {
    const [ax, bx] = [Math.min(x1, x2), Math.max(x1, x2)];
    const [ay, by] = [Math.min(y1, y2), Math.max(y1, y2)];
    const y0 = o.y0 ?? 0;
    const layer = o.layer ?? 'base';
    const mesh = add(new THREE.BoxGeometry((bx - ax) / PX, h, (by - ay) / PX), m, layer, X((ax + bx) / 2), y0 + h / 2, Z((ay + by) / 2), o.pick);
    if (o.solid ?? (y0 < 0.6 && h > 0.25 && layer !== 'ceil')) solids.push([X(ax), Z(ay), X(bx), Z(by)]);
    return mesh;
  }
  function cyl(cx: number, cy: number, r: number, h: number, m: THREE.Material, o: BoxOpts & { seg?: number } = {}) {
    const y0 = o.y0 ?? 0;
    const mesh = add(new THREE.CylinderGeometry(r, r, h, o.seg ?? 24), m, o.layer ?? 'base', X(cx), y0 + h / 2, Z(cy), o.pick);
    if (o.solid ?? (y0 < 0.6 && h > 0.25)) solids.push([X(cx) - r, Z(cy) - r, X(cx) + r, Z(cy) + r]);
    return mesh;
  }
  function wall(x1: number, y1: number, x2: number, y2: number, o: { h?: number; color?: number; t?: number; y0?: number } = {}) {
    const t = (o.t ?? 0.2) * PX;
    const m = mat(o.color ?? C.wall, { rough: 0.92, map: PLASTER });
    if (x1 === x2) return box(x1 - t / 2, y1 - t / 2, x1 + t / 2, y2 + t / 2, o.h ?? WALL_H, m, { layer: 'tall', y0: o.y0, solid: !o.y0 });
    return box(x1 - t / 2, y1 - t / 2, x2 + t / 2, y1 + t / 2, o.h ?? WALL_H, m, { layer: 'tall', y0: o.y0, solid: !o.y0 });
  }
  /** Muro horizontal (constante en y) con un arco de paso entre a y b. */
  function archWall(x1: number, x2: number, py: number, a: number, b: number, spring: number, color = C.wall) {
    const w = (x2 - x1) / PX, la = (a - x1) / PX, lb = (b - x1) / PX, r = (lb - la) / 2, t = 0.2;
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.lineTo(la, 0);
    s.lineTo(la, spring);
    s.absarc(la + r, spring, r, Math.PI, 0, true);
    s.lineTo(lb, 0);
    s.lineTo(w, 0);
    s.lineTo(w, WALL_H);
    s.lineTo(0, WALL_H);
    s.lineTo(0, 0);
    const geo = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 24 });
    add(geo, mat(color, { rough: 0.92, map: PLASTER }), 'tall', X(x1), 0, Z(py) - t / 2);
    solids.push([X(x1), Z(py) - t / 2, X(a), Z(py) + t / 2], [X(b), Z(py) - t / 2, X(x2), Z(py) + t / 2]);
  }
  /** Espejo / panel en forma de arco pegado a un muro horizontal (mirando al sur). */
  function archPanel(cx: number, py: number, w: number, h: number, m: THREE.Material, y0: number, layer: Layer = 'tall') {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0);
    s.lineTo(w / 2, 0);
    s.lineTo(w / 2, h - w / 2);
    s.absarc(0, h - w / 2, w / 2, 0, Math.PI, false);
    s.lineTo(-w / 2, 0);
    const geo = new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false, curveSegments: 24 });
    return add(geo, m, layer, X(cx), y0, Z(py), false);
  }

  /* ---------- Utilidades de modelado ---------- */
  const UP = new THREE.Vector3(0, 1, 0);
  const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  /** Grupo colocado en el plano (px) y girado; rotY: hacia dónde mira el frente local (+z). */
  function piece(cx: number, cy: number, rotY = 0, layer: Layer = 'base', y = 0) {
    const g = new THREE.Group();
    g.position.set(X(cx), y, Z(cy));
    g.rotation.y = rotY;
    g.userData.ceil = layer === 'ceil';
    groups[layer].add(g);
    return g;
  }
  function part(g: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    const ceil = !!g.userData.ceil;
    mesh.castShadow = !ceil && !(m as THREE.MeshStandardMaterial).transparent;
    mesh.receiveShadow = true;
    g.add(mesh);
    if (!ceil) pickables.push(mesh);
    return mesh;
  }
  /** Tubo (redondo o cuadrado) entre dos puntos, en coordenadas locales del grupo. */
  function rod(g: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, r: number, m: THREE.Material, square = false) {
    const d = b.clone().sub(a);
    const len = d.length();
    const geo = square ? new THREE.BoxGeometry(r * 2, len, r * 2) : new THREE.CylinderGeometry(r, r, len, 8);
    const mesh = part(g, geo, m, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    mesh.quaternion.setFromUnitVectors(UP, d.normalize());
    return mesh;
  }
  const solidAt = (cx: number, cy: number, r: number) => solids.push([X(cx) - r, Z(cy) - r, X(cx) + r, Z(cy) + r]);
  /** Figura plana extruida, pegada a un muro vertical (x constante) mirando a +x (dir 1) o −x (dir −1). */
  function onWallX(s: THREE.Shape, px: number, cy: number, y0: number, m: THREE.Material, dir: 1 | -1, layer: Layer = 'tall', depth = 0.02) {
    const geo = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 28 });
    geo.rotateY((dir * Math.PI) / 2);
    return add(geo, m, layer, X(px), y0, Z(cy), false);
  }
  const archShape = (w: number, h: number) => {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0);
    s.lineTo(w / 2, 0);
    s.lineTo(w / 2, h - w / 2);
    s.absarc(0, h - w / 2, w / 2, 0, Math.PI, false);
    s.lineTo(-w / 2, 0);
    return s;
  };
  /** Rectángulo con esquinas superiores redondeadas (nicho verde de la barra alta). */
  const niche = (w: number, h: number, r: number) => {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0);
    s.lineTo(w / 2, 0);
    s.lineTo(w / 2, h - r);
    s.absarc(w / 2 - r, h - r, r, 0, Math.PI / 2, false);
    s.lineTo(-w / 2 + r, h);
    s.absarc(-w / 2 + r, h - r, r, Math.PI / 2, Math.PI, false);
    s.lineTo(-w / 2, 0);
    return s;
  };
  /** Tela con pliegues: plano ondulado (ancho w, alto h), de frente a +z. */
  function drape(w: number, h: number, folds: number, amp: number) {
    const g = new THREE.PlaneGeometry(w, h, Math.max(12, folds * 6), 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      p.setZ(i, Math.sin(((x + w / 2) / w) * folds * Math.PI * 2) * amp);
    }
    g.computeVertexNormals();
    return g;
  }

  const metalBlack = mat(0x1c1d1e, { rough: 0.42, metal: 0.55 });
  const leather = mat(0x141414, { rough: 0.5 });
  const plastic = mat(0x1b1c1d, { rough: 0.3 });
  const beech = mat(0xc9a676, { rough: 0.6 });
  const woodMat = mat(0xffffff, { map: woodTex('#8a5a33'), rough: 0.6 });
  const tableWood = mat(0xffffff, { map: woodTex('#8f4a1f'), rough: 0.55 });
  realSet('madera', (d, n, r) => {
    for (const t of [d, n, r]) prepTex(t, 1, 1, t === d);
    for (const [m, tint] of [[tableWood, 0xffffff], [woodMat, 0xffe2c4]] as const) {
      Object.assign(m, { map: d, normalMap: n, roughnessMap: r, roughness: 0.95 });
      m.color.setHex(tint);
      m.needsUpdate = true;
    }
  });
  const wallM = mat(C.wall, { rough: 0.92, map: PLASTER });

  /** Silla alta de barra: patas de tubo cuadrado, aro reposapiés, asiento acolchado y respaldo de escalera. */
  function barStool(cx: number, cy: number, rotY: number, solid = true) {
    const g = piece(cx, cy, rotY);
    const t = 0.17, h = 0.66, r = 0.011;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) rod(g, V3(sx * 0.2, 0, sz * 0.2), V3(sx * t, h, sz * t), r, metalBlack, true);
    const k = 0.192;
    for (const [a, b] of [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]])
      rod(g, V3(a[0] * k, 0.26, a[1] * k), V3(b[0] * k, 0.26, b[1] * k), 0.008, metalBlack, true);
    part(g, new THREE.BoxGeometry(0.4, 0.06, 0.39), leather, 0, h + 0.03, 0.01);
    for (const sx of [-1, 1]) rod(g, V3(sx * t, h, -t), V3(sx * t, h + 0.44, -t - 0.05), r, metalBlack, true);
    for (const yy of [0.22, 0.38]) part(g, new THREE.BoxGeometry(2 * t + 0.02, 0.05, 0.014), metalBlack, 0, h + yy, -t - 0.025 - yy * 0.06);
    if (solid) solidAt(cx, cy, 0.21);
  }
  /** Silla negra tipo Eames: concha, patas de madera clara con tensores. */
  function shellChair(cx: number, cy: number, rotY: number) {
    const g = piece(cx, cy, rotY);
    const seatG = new THREE.CylinderGeometry(0.235, 0.235, 0.035, 28);
    seatG.scale(1, 1, 0.92);
    part(g, seatG, plastic, 0, 0.45, 0.02);
    const shellSide = mat(0x1d1e1f, { rough: 0.35, side: THREE.DoubleSide });
    const back = part(g, new THREE.CylinderGeometry(0.25, 0.22, 0.3, 24, 1, true, Math.PI - 1.15, 2.3), shellSide, 0, 0.63, 0.04);
    back.rotation.x = -0.12;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) rod(g, V3(sx * 0.22, 0, sz * 0.22), V3(sx * 0.1, 0.44, sz * 0.1), 0.015, beech);
    rod(g, V3(-0.17, 0.17, -0.17), V3(0.17, 0.17, 0.17), 0.004, metalBlack);
    rod(g, V3(0.17, 0.17, -0.17), V3(-0.17, 0.17, 0.17), 0.004, metalBlack);
    solidAt(cx, cy, 0.24);
  }
  /** Banca de madera con patas de metal (estudio y pasillo). */
  function bench(x1: number, y1: number, x2: number, y2: number) {
    box(x1, y1, x2, y2, 0.045, woodMat, { y0: 0.43, solid: true });
    const alongX = x2 - x1 > y2 - y1;
    for (const e of alongX ? [x1 + 3, x2 - 5] : [y1 + 3, y2 - 5]) {
      if (alongX) {
        box(e, y1 + 1, e + 2, y1 + 2, 0.43, metalBlack, { solid: false });
        box(e, y2 - 2, e + 2, y2 - 1, 0.43, metalBlack, { solid: false });
        box(e, y1 + 1, e + 2, y2 - 1, 0.025, metalBlack, { y0: 0.08, solid: false });
      } else {
        box(x1 + 1, e, x1 + 2, e + 2, 0.43, metalBlack, { solid: false });
        box(x2 - 2, e, x2 - 1, e + 2, 0.43, metalBlack, { solid: false });
        box(x1 + 1, e, x2 - 1, e + 2, 0.025, metalBlack, { y0: 0.08, solid: false });
      }
    }
  }

  /* --- Base, terraza, pisos --- */
  box(28, 178, 972, 660, 0.12, mat(C.plinth), { y0: -0.17, solid: false });
  box(0, 660, 1000, 760, 0.05, mat(0xd9d4c4, { rough: 0.8 }), { y0: -0.05, solid: false });
  const rail = mat(0xf4f4ef, { rough: 0.5 });
  for (let x = 0; x <= 1000; x += 62) box(x, 752, x + 4, 756, 1.0, rail, { solid: false });
  box(0, 751, 1000, 757, 0.05, rail, { y0: 1.0, solid: false });
  box(0, 752, 1000, 756, 0.03, rail, { y0: 0.5, solid: false });

  const plank = plankTex();
  plank.repeat.set(10 / 3, 9.16 / 3);
  const studioFloor = mat(0xffffff, { map: plank, rough: 0.55 });
  box(40, 190, 540, 648, 0.05, studioFloor, { y0: -0.05, solid: false });
  realSet('piso', (d, n, r) => {
    const img = d.image as HTMLImageElement;
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height);
    const a = px.data;
    for (let i = 0; i < a.length; i += 4) {
      const l = (a[i] * 0.3 + a[i + 1] * 0.59 + a[i + 2] * 0.11) / 255;
      const v = 255 * Math.min(1, 0.1 + l * 0.78);
      a[i] = v + 3;
      a[i + 1] = v + 1;
      a[i + 2] = v - 2;
    }
    g.putImageData(px, 0, 0);
    const grey = new THREE.CanvasTexture(c);
    const [rx, ry] = [10 / 2.4, 9.16 / 2.4];
    prepTex(grey, rx, ry, true);
    prepTex(n, rx, ry);
    prepTex(r, rx, ry);
    Object.assign(studioFloor, { map: grey, normalMap: n, roughnessMap: r, roughness: 0.85 });
    studioFloor.needsUpdate = true;
  });
  const tile = tileTex();
  tile.repeat.set(8.4 / 1.2, 9.16 / 1.2);
  box(540, 190, 960, 648, 0.05, mat(0xffffff, { map: tile, rough: 0.35 }), { y0: -0.05, solid: false });

  /* --- Muros --- */
  wall(40, 190, 960, 190);
  wall(40, 190, 40, 648);
  wall(960, 190, 960, 648);
  wall(40, 648, 530, 648);
  // Fachada de la barra: verde con puerta y ventanales de vidrio (cortinas blancas)
  wall(540, 648, 580, 648, { color: C.green });
  box(580, 643, 640, 653, WALL_H - 2.4, mat(C.green, { rough: 0.9 }), { layer: 'tall', y0: 2.4, solid: false });
  box(582, 646, 638, 650, 2.4, GLASS, { layer: 'tall', solid: true, pick: false }); // puerta de vidrio
  wall(640, 648, 680, 648, { color: C.green });
  const sheer = mat(0xffffff, { map: curtainTex(), opacity: 0.75, rough: 1, side: THREE.DoubleSide });
  for (const [a, b] of [
    [685, 750],
    [758, 828],
    [836, 935],
  ]) {
    box(a, 646, b, 650, 2.6, GLASS, { layer: 'tall', solid: true, pick: false });
    box(a, 643, b, 653, WALL_H - 2.6, mat(C.green, { rough: 0.9 }), { layer: 'tall', y0: 2.6, solid: false });
    // cortinas recogidas a los lados
    for (const cx of [a + 7, b - 7]) add(drape(0.32, 2.55, 3, 0.04), sheer, 'tall', X(cx), 1.33, Z(640), false);
    box(a, 639, b, 641, 0.03, metalBlack, { layer: 'tall', y0: 2.62, solid: false, pick: false });
  }
  for (const x of [754, 832]) box(x - 4, 643, x + 4, 653, WALL_H, mat(C.green, { rough: 0.9 }), { layer: 'tall' });
  wall(935, 648, 950, 648, { color: C.green });
  // Interiores
  wall(540, 190, 540, 240);
  wall(540, 300, 540, 636);
  box(535, 240, 545, 300, WALL_H - 2.2, mat(C.wall), { layer: 'tall', y0: 2.2, solid: false }); // dintel puerta estudio
  archWall(540, 640, 340, 562, 624, 1.75); // arco barra → pasillo
  wall(640, 340, 960, 340);
  wall(900, 190, 900, 250, { t: 0.14 });
  wall(900, 300, 900, 340, { t: 0.14 });
  box(897, 250, 903, 300, WALL_H - 2.1, mat(C.wall), { layer: 'tall', y0: 2.1, solid: false });

  /* --- Techo plano negro con vigas de acero (solo en recorrido); muros rectos hasta el techo --- */
  const deck = deckTex();
  deck.repeat.set(46, 1);
  const ceilMat = mat(0xffffff, { rough: 0.8, metal: 0.2, map: deck, side: THREE.DoubleSide });
  const steelBlack = mat(0x0f100f, { rough: 0.55, metal: 0.4 });
  box(40, 190, 960, 648, 0.05, ceilMat, { layer: 'ceil', y0: WALL_H, solid: false }).castShadow = true;
  const vY = (_v: unknown, _m: number) => WALL_H;
  const vS = null, vB = null;
  for (const x of [130, 220, 310, 400, 490]) box(x - 3, 192, x + 3, 646, 0.2, steelBlack, { layer: 'ceil', y0: WALL_H - 0.2, solid: false });
  for (const y of [240, 400, 480, 560, 630]) box(542, y - 3, 958, y + 3, 0.2, steelBlack, { layer: 'ceil', y0: WALL_H - 0.2, solid: false });
  // Armadura de acero a lo largo de los muros largos del estudio
  {
    const g = piece(0, 0, 0, 'ceil');
    g.position.set(0, 0, 0);
    for (const py of [197, 641]) {
      const z = Z(py);
      rod(g, V3(X(40), 2.92, z), V3(X(540), 2.92, z), 0.035, steelBlack, true);
      rod(g, V3(X(40), WALL_H - 0.04, z), V3(X(540), WALL_H - 0.04, z), 0.035, steelBlack, true);
      for (let x = X(40), i = 0; x < X(540) - 0.3; x += 0.5, i++)
        rod(g, V3(x, i % 2 ? 2.92 : WALL_H - 0.04, z), V3(x + 0.5, i % 2 ? WALL_H - 0.04 : 2.92, z), 0.016, steelBlack);
    }
  }
  // Luz lineal del estudio (tubos colgados en diagonal)
  const led = mat(0xffffff, { emissive: 0xffffff, ei: 2.4 });
  for (const [x, y, a] of [
    [150, 300, 0.5],
    [400, 300, -0.5],
    [150, 540, -0.5],
    [400, 540, 0.5],
  ]) {
    const g = piece(x, y, a, 'ceil', vY(vS, Z(y)) - 0.35);
    part(g, new THREE.BoxGeometry(1.5, 0.045, 0.06), led, 0, 0, 0);
    rod(g, V3(-0.6, 0, 0), V3(-0.6, 0.35, 0), 0.004, steelBlack);
    rod(g, V3(0.6, 0, 0), V3(0.6, 0.35, 0), 0.004, steelBlack);
  }

  /* ---------- Estudio ---------- */
  const MIRROR_FRAME = mat(0xf3ecdf, { rough: 0.5 });
  box(60, 640, 520, 645, 2.0, MIRROR_BACK, { layer: 'tall', y0: 0.14, solid: false }); // espejo corrido (muro sur)
  mirror(new THREE.PlaneGeometry(9.2, 2.0), X(290), 1.14, Z(639.8), Math.PI);
  box(56, 637, 524, 646, 0.12, MIRROR_FRAME, { layer: 'tall', solid: false });
  // Esquinas: pilastras al poniente y columnas redondas al oriente
  box(42, 192, 56, 206, WALL_H, wallM, { layer: 'tall' });
  box(42, 632, 56, 646, WALL_H, wallM, { layer: 'tall' });
  cyl(505, 203, 0.13, WALL_H, wallM, { layer: 'tall' });
  cyl(522, 628, 0.13, WALL_H, wallM, { layer: 'tall' });
  // Muro norte: 4 espejos de arco, soportes de suspensión, 2 minisplits y extractor
  for (const cx of [88, 192, 318, 452]) {
    add(new THREE.ExtrudeGeometry(archShape(0.86, 2.02), { depth: 0.02, bevelEnabled: false, curveSegments: 24 }), MIRROR_FRAME, 'tall', X(cx), 0.04, Z(195.05), false);
  }
  {
    const shapes = [88, 192, 318, 452].map((cx) => {
      const sh = archShape(0.82, 1.98), dx = X(cx) - X(270);
      return new THREE.Shape(sh.getPoints(24).map((p) => new THREE.Vector2(p.x + dx, p.y)));
    });
    mirror(new THREE.ShapeGeometry(shapes), X(270), 0.06, Z(196.2));
  }
  const yellow = mat(C.yellow, { rough: 0.6 });
  const webbing = mat(0x1a1a1a, { rough: 0.85 });
  /** Brazo de pared con correa amarilla (TRX de muro). */
  const grip = mat(0x151515, { rough: 0.7 });
  /** Cinta plana (correa) entre dos puntos. */
  function strap(g: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, w: number, m: THREE.Material = yellow) {
    const d = b.clone().sub(a);
    const mesh = part(g, new THREE.BoxGeometry(w, d.length(), 0.006), m, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    mesh.quaternion.setFromUnitVectors(UP, d.normalize());
    return mesh;
  }
  /** Brazo de pared con la correa guardada (cerrada): recogida en un lazo corto con las asas juntas. */
  const steelM = mat(0xc9ccce, { metal: 0.9, rough: 0.25 });
  /** Lazo cerrado de correa amarilla: una sola cinta plana continua (baja, da la vuelta y sube al mismo punto). */
  const yellowBand = mat(C.yellow, { rough: 0.6, side: THREE.DoubleSide });
  function strapLoop(g: THREE.Object3D, x: number, y: number, z: number, len: number, spread = 0.05, w = 0.036) {
    const r = spread, cy = -len + r, pts: [number, number][] = [];
    const N = 10;
    for (let k = 0; k <= N; k++) pts.push([lerp(-0.006, -r, k / N), lerp(0, cy, k / N)]); // baja
    for (let k = 1; k < 18; k++) {
      const a = Math.PI + (k / 18) * Math.PI; // vuelta por abajo
      pts.push([Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    for (let k = 0; k <= N; k++) pts.push([lerp(r, 0.006, k / N), lerp(cy, 0, k / N)]); // sube
    const pos: number[] = [], idx: number[] = [];
    pts.forEach(([px, py], k) => {
      pos.push(px, py, -w / 2, px, py, w / 2);
      if (k) idx.push(2 * k - 2, 2 * k - 1, 2 * k, 2 * k - 1, 2 * k + 1, 2 * k);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const m = part(g, geo, yellowBand, x, y, z);
    m.rotation.y = 0.35;
    return m;
  }
  /** Brazo de pared: placa negra con 4 tornillos, tubo cuadrado, mosquetón negro y la correa cerrada en lazo. */
  function wallAnchor(cx: number) {
    const g = piece(cx, 195.5, 0, 'tall');
    part(g, new THREE.BoxGeometry(0.26, 0.3, 0.02), metalBlack, 0, 2.2, 0.01);
    for (const [bx, by] of [[-0.08, 0.09], [0.08, 0.09], [-0.08, -0.09], [0.08, -0.09]])
      part(g, new THREE.CylinderGeometry(0.012, 0.012, 0.02, 8), mat(0xb59a4a, { metal: 0.8, rough: 0.3 }), bx, 2.2 + by, 0.025).rotation.x = Math.PI / 2;
    rod(g, V3(0, 2.22, 0.02), V3(0, 2.22, 0.42), 0.02, metalBlack, true);
    const ring = part(g, new THREE.TorusGeometry(0.025, 0.007, 6, 16), plastic, 0, 2.17, 0.4);
    ring.scale.y = 1.5;
    strapLoop(g, 0, 2.12, 0.4, 0.5, 0.04);
  }
  for (const cx of [58, 150, 262, 410]) wallAnchor(cx);
  for (const cx of [118, 388]) {
    box(cx - 22, 196, cx + 22, 207, 0.3, plastic, { layer: 'tall', y0: 2.68, solid: false });
    box(cx - 20, 206.5, cx + 20, 207.5, 0.03, mat(0x3a5a78, { emissive: 0x6fa8d6, ei: 0.6 }), { layer: 'tall', y0: 2.92, solid: false });
  }
  box(222, 196, 238, 200, 0.32, mat(0x55585a, { rough: 0.5 }), { layer: 'tall', y0: 2.3, solid: false }); // extractor
  // Bocinas: muro del logo (sur-poniente) y muro de la puerta (sur-oriente)
  const speaker = mat(0x111111, { rough: 0.6 });
  box(46, 589, 58, 611, 0.56, speaker, { layer: 'tall', y0: 2.05, solid: false });
  box(522, 584, 534, 606, 0.56, speaker, { layer: 'tall', y0: 2.15, solid: false });
  // Correas de suspensión colgando de la bóveda: tira negra, rollo enrollado y asas amarillas
  /** Funda negra fruncida (liga con su forro): cilindro con arrugas irregulares. */
  function sleeve(len: number) {
    const geo = new THREE.CylinderGeometry(0.045, 0.045, len, 14, Math.round(len * 45));
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x);
      const k = 1 + 0.24 * Math.sin(y * 34 + 1.8 * Math.sin(a * 3 + y * 7)) + 0.1 * Math.sin(a * 5 + y * 13);
      p.setXYZ(i, x * k + Math.sin(y * 4) * 0.012, y, z * k);
    }
    geo.computeVertexNormals();
    return geo;
  }
  /** Correa de suspensión colgada del techo: cable con mosquetón, liga negra fruncida, puntas con argolla y cinta amarilla con lazo. */
  function suspension(cx: number, cy: number, kind: number) {
    const top = vY(vS, Z(cy));
    const g = piece(cx, cy, cx * 0.37, 'ceil');
    const y0 = 2.85, L = 1.0, yb = y0 - L;
    rod(g, V3(0, top, 0), V3(0, y0 + 0.08, 0), 0.006, steelM);
    part(g, new THREE.TorusGeometry(0.022, 0.006, 6, 14), steelM, 0, y0 + 0.05, 0).scale.y = 1.6;
    const offs = kind === 1 ? [-0.045, 0.045] : [0];
    for (const ox of offs) {
      part(g, sleeve(L), webbing, ox, y0 - L / 2, 0);
      part(g, new THREE.BoxGeometry(0.05, 0.12, 0.012), webbing, ox, yb - 0.04, 0);
      part(g, new THREE.TorusGeometry(0.022, 0.005, 6, 14), steelM, ox, yb - 0.12, 0);
    }
    if (kind !== 1) part(g, new THREE.BoxGeometry(0.05, 0.12, 0.012), webbing, 0.05, yb - 0.04, 0.01);
    // cinta amarilla a un lado de la liga, terminando en lazo bajo las puntas
    const sx = kind === 1 ? 0.0 : 0.065;
    strap(g, V3(sx, y0, 0.03), V3(sx + 0.01, yb + 0.05, 0.035), kind === 2 ? 0.045 : 0.03);
    strapLoop(g, sx + 0.01, yb + 0.05, 0.035, 0.32, 0.03);
  }
  for (const [x, y] of [
    [92, 565],
    [130, 300],
    [235, 248],
    [300, 430],
    [425, 330],
    [470, 575],
  ])
    suspension(x, y, Math.round(x + y) % 3);

  // Muro del logo (poniente): logo, bocina, pelotas rosas, banca, rodillos y aros
  const logoMat = new THREE.MeshBasicMaterial({ transparent: true, toneMapped: false });
  const logoTex = logoTexture(() => {
    logoMat.needsUpdate = true;
    requestDraw();
  });
  logoMat.map = logoTex;
  {
    const g = new THREE.PlaneGeometry(2.0, 2.0 * (314 / 1108));
    g.rotateY(Math.PI / 2);
    add(g, logoMat, 'tall', X(45.5), 2.62, Z(482), false);
    const g2 = new THREE.PlaneGeometry(2.5, 2.5 * (314 / 1108));
    add(g2, logoMat, 'tall', X(795), 2.4, Z(345.6), false); // logo detrás de la barra
  }
  const ball = mat(C.pink, { rough: 0.45 });
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) {
      add(new THREE.SphereGeometry(0.115, 24, 16), ball, 'tall', X(51.5), 1.02 + r * 0.34, Z(423 + c * 17), false);
      box(45, 422 + c * 17, 48, 424 + c * 17, 0.03, metalBlack, { layer: 'tall', y0: 1.0 + r * 0.34, solid: false });
    }
  bench(46, 413, 62, 467);
  for (const [y1, y2, c, h] of [
    [420, 428, 0x2f4f7a, 0.12],
    [430, 437, 0x7a4a8a, 0.1],
    [452, 462, 0x333333, 0.14],
  ] as const)
    box(48, y1, 58, y2, h, mat(c, { rough: 0.7 }), { y0: 0.475, solid: false });
  // Racks con rodillos (horizontales, a lo largo del muro) y aros colgados debajo
  const foam = mat(0x1b1b1b, { rough: 0.8 });
  for (const yc of [334, 306]) {
    for (const dy of [-10, 10]) box(45, yc + dy - 0.6, 47, yc + dy + 0.6, 0.95, metalBlack, { layer: 'tall', y0: 1.02, solid: false });
    for (let r = 0; r < 5; r++) {
      const g = new THREE.CylinderGeometry(0.075, 0.075, 0.46, 20);
      g.rotateX(Math.PI / 2);
      add(g, foam, 'tall', X(50.5), 1.12 + r * 0.18, Z(yc), false);
    }
  }
  for (const yc of [345, 320, 295]) {
    const g = new THREE.TorusGeometry(0.135, 0.022, 10, 30);
    g.rotateY(Math.PI / 2);
    add(g, foam, 'tall', X(47.5), 0.82, Z(yc), false);
    box(45, yc - 0.5, 47.5, yc + 0.5, 0.05, metalBlack, { layer: 'tall', y0: 0.94, solid: false });
  }
  // Muro de la puerta (oriente): 2 libreros negros con equipo, bote y 2 bancas
  function shelfUnit(y1: number, y2: number) {
    const x1 = 514, x2 = 532, h = 1.9;
    box(x2 - 1, y1, x2, y2, h, plastic, { solid: true });
    box(x1, y1, x2, y1 + 1, h, plastic, { solid: true });
    box(x1, y2 - 1, x2, y2, h, plastic, { solid: true });
    box(x1, y1, x2, y2, 0.03, plastic, { y0: h - 0.03, solid: false });
    const items = [0x222222, 0xf0a6c4, 0x2f4f7a, 0x333333, 0xb1b778];
    for (let i = 0; i < 5; i++) {
      const y0 = 0.08 + i * 0.4;
      box(x1, y1 + 1, x2 - 1, y2 - 1, 0.025, plastic, { y0, solid: false });
      const n = 2 + (i % 2);
      for (let k = 0; k < n; k++) {
        const a = y1 + 2 + (k * (y2 - y1 - 4)) / n;
        box(x1 + 3, a + 0.5, x2 - 3, a + (y2 - y1 - 4) / n - 0.5, 0.12 + ((i + k) % 3) * 0.06, mat(items[(i * 2 + k) % items.length], { rough: 0.7 }), { y0: y0 + 0.025, solid: false });
      }
    }
  }
  shelfUnit(208, 223);
  shelfUnit(224, 239);
  // Marco blanco de la puerta del estudio
  box(533, 238, 547, 241, 2.22, MIRROR_FRAME, { layer: 'tall', solid: false });
  box(533, 299, 547, 302, 2.22, MIRROR_FRAME, { layer: 'tall', solid: false });
  cyl(526, 312, 0.13, 0.55, mat(C.steel, { metal: 0.7, rough: 0.3 }));
  bench(516, 330, 532, 390);
  bench(516, 430, 532, 490);

  /* ---------- Pasillo: vestidor, lockers, lavabo, baño ---------- */
  const olive = mat(0x7f9445, { rough: 0.9, map: PLASTER });
  const VH = 2.75;
  // Vestidor: caja con caras exteriores verdes (sur y oriente), interior blanco; puerta hacia el pasillo
  // (sin caras encimadas: cada pieza termina donde empieza la otra, para que no parpadeen)
  box(598, 196, 602, 258, VH - 0.004, wallM, { layer: 'tall' }); // muro poniente (interior blanco)
  box(596, 196, 598, 264, VH, olive, { layer: 'tall', solid: false });
  box(602, 258, 680, 261, VH - 0.004, wallM, { layer: 'tall' }); // muro sur
  box(598, 261, 684, 264, VH, olive, { layer: 'tall', solid: false });
  box(680, 196, 684, 206, VH, olive, { layer: 'tall' }); // frente oriente, a los lados del vano
  box(680, 252, 684, 261, VH, olive, { layer: 'tall' });
  box(680, 206, 684, 252, VH - 2.12, olive, { layer: 'tall', y0: 2.12, solid: false });
  // Espejo de arco recargado en el muro del fondo, una silla alta, cortina gris con su riel
  mirror(new THREE.ShapeGeometry(archShape(0.74, 1.8), 24), X(603.2), 0.03, Z(229), Math.PI / 2);
  box(602, 210, 603, 248, 0.05, MIRROR_FRAME, { layer: 'tall', y0: 0, solid: false });
  barStool(642, 238, Math.PI / 2 + 0.1, false);
  solids.push([X(628), Z(224), X(656), Z(252)]);
  {
    const g = piece(686, 229, Math.PI / 2, 'tall');
    rod(g, V3(-0.5, 2.13, 0), V3(0.5, 2.13, 0), 0.01, metalBlack);
    const cur = part(g, drape(0.36, 2.08, 3, 0.035), mat(0x4a4b4d, { rough: 1, side: THREE.DoubleSide }), 0.3, 1.07, 0);
    cur.castShadow = true;
  }
  // Muro norte: banca, lockers (3 columnas), carrito, lavabo con espejo redondo y despachador
  bench(690, 196, 760, 212);
  const lockerM = mat(0x18191b, { rough: 0.45, metal: 0.35 });
  const seam = mat(0x070707, { rough: 0.8 });
  for (const [x1, x2, doors] of [
    [770, 790, 4],
    [790, 810, 4],
    [810, 840, 2],
  ] as const) {
    box(x1, 196, x2, 222, 1.95, lockerM);
    box(x2 - 0.3, 221.6, x2 + 0.3, 222.4, 1.95, seam, { solid: false });
    for (let d = 1; d < doors; d++) box(x1, 221.6, x2, 222.4, 0.012, seam, { y0: (1.95 * d) / doors, solid: false });
    for (let d = 0; d < doors; d++) {
      const yb = (1.95 * (d + 1)) / doors - 0.18;
      box(x2 - 4, 222, x2 - 3, 223, 0.07, mat(0x777777, { metal: 0.8, rough: 0.3 }), { y0: yb - 0.07, solid: false });
      for (let v = 0; v < 3; v++) box(x1 + 4, 222, x2 - 4, 222.3, 0.008, seam, { y0: (1.95 * d) / doors + 0.06 + v * 0.025, solid: false });
    }
  }
  {
    const g = piece(853, 206);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) rod(g, V3(sx * 0.17, 0.05, sz * 0.13), V3(sx * 0.17, 0.82, sz * 0.13), 0.008, plastic);
    for (const yy of [0.1, 0.42, 0.78]) part(g, new THREE.BoxGeometry(0.36, 0.08, 0.28), plastic, 0, yy, 0);
    part(g, new THREE.BoxGeometry(0.1, 0.16, 0.08), mat(0xf0a6c4), -0.08, 0.9, 0);
    part(g, new THREE.CylinderGeometry(0.035, 0.035, 0.2, 10), mat(0xffffff), 0.06, 0.92, 0.02);
    part(g, new THREE.BoxGeometry(0.14, 0.12, 0.12), mat(0x9fc49a), 0.05, 0.52, 0);
  }
  box(866, 196, 894, 218, 0.8, mat(C.white, { rough: 0.4 })); // mueble del lavabo
  box(865, 195, 895, 220, 0.07, mat(0xffffff, { rough: 0.2 }), { y0: 0.8, solid: false });
  box(870, 202, 890, 215, 0.02, mat(0xe8e8e4, { rough: 0.1 }), { y0: 0.86, solid: false });
  box(879.5, 197, 880.5, 200, 0.22, mat(C.steel, { metal: 0.9, rough: 0.2 }), { y0: 0.87, solid: false });
  box(880, 218.2, 880.4, 218.6, 0.62, mat(0xe2e0da), { y0: 0.12, solid: false });
  {
    const g = new THREE.CircleGeometry(0.31, 48);
    mirror(g, X(880), 1.55, Z(195.6));
  }
  box(893, 196, 899, 202, 0.36, plastic, { layer: 'tall', y0: 1.35, solid: false }); // despachador de toallas
  box(899, 250, 902, 300, 2.1, mat(C.white, { rough: 0.5 }), { layer: 'tall' }); // puerta del baño
  box(898.4, 270, 898.8, 280, 0.18, mat(0x8a6a3a), { layer: 'tall', y0: 1.45, solid: false });
  box(920, 194, 950, 206, 0.75, mat(C.white, { rough: 0.3 }));
  cyl(935, 226, 0.2, 0.42, mat(C.white, { rough: 0.3 }));
  // Muro sur: bancas
  bench(700, 322, 760, 336);
  bench(820, 322, 880, 336);
  // Riel de luz con spots
  {
    const g = piece(0, 0, 0, 'ceil');
    g.position.set(0, 0, 0);
    rod(g, V3(X(640), 3.3, Z(318)), V3(X(890), 3.3, Z(318)), 0.02, steelBlack, true);
    for (const x of [670, 730, 790, 850]) {
      part(g, new THREE.CylinderGeometry(0.04, 0.05, 0.12, 12), steelBlack, X(x), 3.22, Z(318));
      part(g, new THREE.CircleGeometry(0.038, 16), mat(0xffffff, { emissive: 0xfff2dc, ei: 3 }), X(x), 3.159, Z(318)).rotation.x = Math.PI / 2;
    }
  }

  /* ---------- Barra & café ---------- */
  // Nicho verde olivo de esquinas redondas con barra alta de madera y estructura negra
  onWallX(niche(3.5, 2.5, 0.55), 545.4, 460, 0, olive, 1, 'tall', 0.01);
  box(548, 392, 571, 528, 0.04, tableWood, { y0: 1.0, solid: true });
  box(548, 392, 571, 528, 0.03, metalBlack, { y0: 0.97, solid: false });
  for (const y of [394, 460, 526]) {
    box(550, y - 1, 552, y + 1, 0.97, metalBlack, { solid: false });
    box(567, y - 1, 569, y + 1, 0.97, metalBlack, { solid: false });
    box(550, y - 1, 569, y + 1, 0.03, metalBlack, { y0: 0.02, solid: false });
  }
  box(556, 414, 562, 420, 0.1, mat(0xffffff), { y0: 1.04, solid: false }); // servilletero
  for (const y of [412, 446, 480, 514]) barStool(582, y, -Math.PI / 2);
  // Interior del arco hacia el pasillo en verde
  for (const [a, b] of [[562, 563.4], [622.6, 624]]) box(a, 335.6, b, 344.4, 1.75, olive, { layer: 'tall', solid: false });

  /** Pieza en forma de cápsula (puntas redondeadas) de x1 a x2, centrada en cy, ancho w (px). */
  const BAR_Y = 437;
  const curveY = (_px: number) => BAR_Y;
  const lime = mat(0xa3c05e, { rough: 0.75 });
  const tileTop = mat(0xffffff, { rough: 0.22, map: counterTileTex() });
  function counter(x1: number, x2: number, y1: number, y2: number, h: number, m: THREE.Material, y0: number, solid = true) {
    const s = new THREE.Shape();
    const r = (y2 - y1) / 2 / PX;
    s.moveTo(X(x1) + r, -Z(y1));
    s.lineTo(X(x2), -Z(y1));
    s.lineTo(X(x2), -Z(y2));
    s.lineTo(X(x1) + r, -Z(y2));
    s.absarc(X(x1) + r, -Z((y1 + y2) / 2), r, (3 * Math.PI) / 2, Math.PI / 2, true);
    const geo = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 24 });
    geo.rotateX(-Math.PI / 2);
    add(geo, m, 'base', 0, y0, 0);
    if (solid) solids.push([X(x1), Z(y1), X(x2), Z(y2)]);
  }
  // Barra: punta redondeada al poniente; al oriente llega hasta la pared de la bodeguita
  counter(684, 905, BAR_Y - 17, BAR_Y + 17, 1.0, lime, 0);
  counter(682, 905, BAR_Y - 19, BAR_Y + 19, 0.06, tileTop, 1.0, false);
  // Contrabarra (muro norte): base verde con repisas abiertas, cubierta de azulejo blanco, tarja y electrodomésticos
  counter(650, 905, 346, 374, 0.88, lime, 0);
  counter(648, 905, 345, 377, 0.06, tileTop, 0.88, false);
  for (const [a, b] of [[690, 735], [745, 790], [850, 895]]) {
    box(a, 374, b, 374.6, 0.62, mat(0x5d6d2f, { rough: 0.9 }), { y0: 0.14, solid: false, pick: false }); // hueco de repisa
    box(a, 374, b, 374.8, 0.02, mat(0xece6d6), { y0: 0.42, solid: false, pick: false });
  }
  const steel = mat(C.steel, { metal: 0.75, rough: 0.28 });
  box(790, 350, 840, 368, 0.012, mat(0x8a8d8c, { metal: 0.9, rough: 0.2 }), { y0: 0.941, solid: false }); // tarja
  box(814, 347, 816, 349, 0.3, steel, { y0: 0.94, solid: false });
  box(814, 347, 816, 356, 0.02, steel, { y0: 1.22, solid: false });
  box(668, 350, 680, 362, 0.28, plastic, { y0: 0.94, solid: false }); // cafetera de cápsulas
  box(690, 352, 698, 360, 0.12, plastic, { y0: 0.94, solid: false }); // licuadora
  box(690, 352, 698, 360, 0.24, mat(0xd8e4e6, { opacity: 0.5, rough: 0.05 }), { y0: 1.06, solid: false, pick: false });
  cyl(716, 356, 0.08, 0.2, steel, { y0: 0.94, solid: false }); // tetera
  for (let i = 0; i < 6; i++) cyl(744 + i * 5, 352, 0.025, 0.22 + (i % 3) * 0.06, mat([0x7a2a1e, 0xe9e2cc, 0x2b2b2b][i % 3], { rough: 0.3 }), { y0: 0.94, solid: false });
  cyl(860, 358, 0.09, 0.08, mat(0xf0a6c4, { rough: 0.4 }), { y0: 0.94, solid: false });
  // Sobre la barra: 2 cafeteras de espresso, molino, accesorios y vitrina refrigerada
  const onTop = (px: number, w: number, d: number, h: number, m: THREE.Material, dy = 0) => {
    const cy = curveY(px) + dy;
    box(px - w / 2, cy - d / 2, px + w / 2, cy + d / 2, h, m, { y0: 1.06, solid: false });
  };
  // Cafetera de espresso tipo Breville (acero cepillado, manómetro, portafiltro, vaporizador y tolva) mirando al barista
  const brushed = mat(0xc9cbcb, { metal: 0.85, rough: 0.33 });
  const ceramic = mat(0xf7f5f0, { rough: 0.25 });
  const smoke = mat(0x3a3530, { opacity: 0.55, rough: 0.08 });
  const beans = mat(0x3b2416, { rough: 0.7 });
  function espresso(px: number, dy: number) {
    const g = piece(px, curveY(px) + dy, Math.PI, 'base', 1.06);
    part(g, new RoundedBoxGeometry(0.33, 0.4, 0.31, 3, 0.025), brushed, 0, 0.2, 0);
    part(g, new RoundedBoxGeometry(0.28, 0.12, 0.01, 2, 0.004), plastic, 0, 0.31, 0.153); // panel frontal
    const dial = new THREE.CylinderGeometry(0.036, 0.036, 0.012, 32).rotateX(Math.PI / 2);
    part(g, dial, brushed, 0, 0.31, 0.16);
    part(g, new THREE.CircleGeometry(0.03, 32), ceramic, 0, 0.31, 0.1665); // carátula del manómetro
    rod(g, V3(0, 0.31, 0.167), V3(0.018, 0.326, 0.167), 0.002, plastic);
    for (const bx of [-0.1, -0.065, 0.065, 0.1]) part(g, new THREE.CylinderGeometry(0.011, 0.011, 0.01, 16).rotateX(Math.PI / 2), brushed, bx, 0.31, 0.16);
    part(g, new THREE.CylinderGeometry(0.045, 0.045, 0.04, 28), brushed, 0, 0.215, 0.19); // grupo
    part(g, new THREE.CylinderGeometry(0.041, 0.037, 0.028, 28), brushed, 0, 0.183, 0.19); // portafiltro
    rod(g, V3(0, 0.18, 0.225), V3(0, 0.165, 0.33), 0.011, plastic); // mango
    part(g, new RoundedBoxGeometry(0.29, 0.03, 0.13, 2, 0.008), mat(0x2b2c2d, { metal: 0.6, rough: 0.35 }), 0, 0.016, 0.205); // charola de goteo
    for (let i = -6; i <= 6; i++) part(g, new THREE.BoxGeometry(0.004, 0.002, 0.11), brushed, i * 0.02, 0.032, 0.205);
    part(g, new THREE.CylinderGeometry(0.03, 0.024, 0.055, 24), ceramic, 0, 0.06, 0.2); // taza
    rod(g, V3(0.15, 0.27, 0.12), V3(0.175, 0.08, 0.19), 0.006, brushed); // vaporizador
    part(g, new THREE.CylinderGeometry(0.016, 0.016, 0.03, 16), plastic, 0.165, 0.33, 0.13);
    // tolva con café
    part(g, new THREE.CylinderGeometry(0.075, 0.05, 0.16, 28, 1, true), smoke, -0.07, 0.48, -0.03);
    part(g, new THREE.CylinderGeometry(0.062, 0.05, 0.08, 24), beans, -0.07, 0.44, -0.03);
    part(g, new THREE.CylinderGeometry(0.078, 0.078, 0.02, 28), plastic, -0.07, 0.57, -0.03);
    part(g, new THREE.CylinderGeometry(0.038, 0.03, 0.045, 20), ceramic, 0.08, 0.425, -0.04); // tazas sobre el calentador
    part(g, new THREE.CylinderGeometry(0.038, 0.03, 0.045, 20), ceramic, 0.08, 0.47, -0.04);
  }
  /** Molino de café: cuerpo negro, tolva ahumada, boquilla y contenedor */
  function grinder(px: number, dy: number) {
    const g = piece(px, curveY(px) + dy, Math.PI, 'base', 1.06);
    part(g, new RoundedBoxGeometry(0.16, 0.3, 0.22, 3, 0.02), plastic, 0, 0.15, -0.02);
    part(g, new RoundedBoxGeometry(0.14, 0.02, 0.1, 2, 0.006), brushed, 0, 0.01, 0.1);
    part(g, new THREE.CylinderGeometry(0.03, 0.02, 0.05, 20), brushed, 0, 0.14, 0.12);
    part(g, new THREE.CylinderGeometry(0.035, 0.035, 0.07, 20, 1, true), brushed, 0, 0.055, 0.12); // contenedor
    part(g, new THREE.CylinderGeometry(0.075, 0.045, 0.2, 28, 1, true), smoke, 0, 0.4, -0.02);
    part(g, new THREE.CylinderGeometry(0.065, 0.045, 0.12, 24), beans, 0, 0.36, -0.02);
    part(g, new THREE.CylinderGeometry(0.078, 0.078, 0.02, 28), plastic, 0, 0.51, -0.02);
    part(g, new THREE.CylinderGeometry(0.018, 0.018, 0.012, 16).rotateX(Math.PI / 2), brushed, 0.04, 0.24, 0.092);
  }
  espresso(745, -3);
  espresso(836, -4);
  grinder(768, -3);
  onTop(780, 6, 6, 0.14, plastic, 2);
  onTop(795, 18, 9, 0.012, plastic, 4);
  onTop(722, 14, 12, 0.22, plastic, -2);
  {
    const cy = BAR_Y - 2;
    box(866, cy - 12, 903, cy + 10, 0.12, plastic, { y0: 1.06, solid: false });
    box(866, cy - 12, 903, cy + 10, 0.5, mat(0xdfeef0, { opacity: 0.3, rough: 0.05 }), { y0: 1.18, solid: false, pick: false });
    box(866, cy - 12, 903, cy + 10, 0.03, plastic, { y0: 1.68, solid: false });
    for (const yy of [1.33, 1.5]) box(868, cy - 10, 901, cy + 8, 0.012, mat(0xd8d8d8, { metal: 0.6, rough: 0.3 }), { y0: yy, solid: false });
  }
  cyl(662, 386, 0.15, 0.7, mat(C.steel, { metal: 0.7, rough: 0.3 })); // bote
  // Bodeguita blanca al final de la barra: puerta y minisplit al frente; espejo ondulado en su cara hacia las mesas
  box(905, 345, 955, 470, WALL_H, wallM, { layer: 'tall' });
  box(902.6, 356, 905, 404, 2.15, mat(C.white, { rough: 0.45 }), { layer: 'tall', solid: false });
  for (const yy of [0.35, 1.2]) box(902.2, 363, 902.6, 397, 0.55, mat(0xf3f1ea, { rough: 0.4 }), { layer: 'tall', y0: yy, solid: false });
  box(901.8, 398, 902.6, 401, 0.03, mat(C.steel, { metal: 0.9, rough: 0.2 }), { layer: 'tall', y0: 1.02, solid: false });
  box(894, 358, 905, 404, 0.3, plastic, { layer: 'tall', y0: 2.72, solid: false }); // minisplit
  {
    const s = new THREE.Shape();
    const pts: THREE.Vector2[] = [];
    const H = 1.45;
    for (let i = 0; i <= 24; i++) {
      const v = (i / 24) * H;
      pts.push(new THREE.Vector2(0.2 + 0.05 * Math.sin(v * 4.2 + 0.6), v));
    }
    for (let i = 24; i >= 0; i--) {
      const v = (i / 24) * H;
      pts.push(new THREE.Vector2(-0.2 + 0.05 * Math.sin(v * 4.2 + 2.2), v));
    }
    s.setFromPoints(pts);
    mirror(new THREE.ShapeGeometry(s), X(920), 0.72, Z(470.1));
  }
  // Muro oriente verde (40 cm de grueso) con nicho de arco hundido, blanco por dentro
  const limeWall = mat(0xa7c26c, { rough: 0.9, map: PLASTER });
  {
    const y1 = 470, y2 = 643, a = 526, b = 572, spring = 1.85, depth = 0.4;
    const w = (y2 - y1) / PX, la = (a - y1) / PX, lb = (b - y1) / PX, r = (lb - la) / 2;
    const sh = new THREE.Shape();
    sh.moveTo(0, 0);
    sh.lineTo(la, 0);
    sh.lineTo(la, spring);
    sh.absarc(la + r, spring, r, Math.PI, 0, true);
    sh.lineTo(lb, 0);
    sh.lineTo(w, 0);
    sh.lineTo(w, WALL_H);
    sh.lineTo(0, WALL_H);
    sh.lineTo(0, 0);
    const geo = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 24 });
    geo.rotateY(-Math.PI / 2);
    add(geo, limeWall, 'tall', X(955), 0, Z(y1));
    solids.push([X(935), Z(y1), X(955), Z(y2)]);
    // interior del nicho en blanco (fondo y orillas)
    onWallX(archShape((b - a) / PX, spring + r), 954.9, (a + b) / 2, 0, mat(0xece1cb, { rough: 0.9, map: PLASTER }), -1, 'tall', 0.005);
  }
  {
    const g = piece(945, 549);
    g.scale.setScalar(0.74);
    part(g, new THREE.CylinderGeometry(0.1, 0.12, 0.2, 14), mat(0xbf2f2f, { rough: 0.6 }), 0, 0.1, 0);
    const pine = mat(0x2f5a33, { rough: 0.9 });
    for (const [r, h, y] of [[0.36, 0.55, 0.45], [0.28, 0.5, 0.78], [0.19, 0.42, 1.06], [0.11, 0.3, 1.3]])
      part(g, new THREE.ConeGeometry(r, h, 14), pine, 0, y, 0);
    part(g, new THREE.OctahedronGeometry(0.05), mat(0xe9c46a, { emissive: 0xe9c46a, ei: 0.6 }), 0, 1.5, 0);
    for (let i = 0; i < 14; i++) {
      const a = i * 2.4, y = 0.3 + (i / 14) * 1.0, r = 0.33 * (1 - (y - 0.2) / 1.25) + 0.03;
      part(g, new THREE.SphereGeometry(0.025, 8, 6), mat(i % 2 ? 0xd4af37 : 0xb22222, { rough: 0.3, metal: 0.4 }), Math.cos(a) * r, y, Math.sin(a) * r);
    }
  }
  // Mesas: dos mesas cuadradas de madera con patas negras delgadas, una junto a la otra frente al ventanal
  function squareTable(x1: number, y1: number) {
    const x2 = x1 + 40, y2 = y1 + 40;
    box(x1, y1, x2, y2, 0.04, tableWood, { y0: 0.74, solid: true });
    const g = piece((x1 + x2) / 2, (y1 + y2) / 2);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) rod(g, V3(sx * 0.36, 0, sz * 0.36), V3(sx * 0.35, 0.74, sz * 0.35), 0.011, metalBlack);
    box(x1 + 2, y1 + 2, x2 - 2, y2 - 2, 0.03, metalBlack, { y0: 0.71, solid: false });
  }
  squareTable(775, 560);
  squareTable(862, 560);
  box(788, 572, 800, 580, 0.1, mat(0xffffff), { y0: 0.78, solid: false });
  shellChair(795, 543, 0);
  shellChair(758, 580, Math.PI / 2);
  shellChair(882, 543, 0);
  shellChair(845, 590, Math.PI / 2);
  // Planta de nochebuena en maceta gris, junto a la puerta
  {
    const g = piece(562, 626);
    part(g, new THREE.CylinderGeometry(0.17, 0.15, 0.42, 20), mat(0x3d3f42, { rough: 0.8 }), 0, 0.21, 0);
    for (let i = 0; i < 16; i++) {
      const a = i * 2.3, rr = 0.06 + (i % 4) * 0.05;
      const leaf = part(g, new THREE.SphereGeometry(0.075, 10, 6), mat(i % 3 ? 0xb8202a : 0x2f5a2c, { rough: 0.7 }), Math.cos(a) * rr, 0.5 + (i % 5) * 0.05, Math.sin(a) * rr);
      leaf.scale.set(1.3, 0.45, 1);
    }
    solidAt(562, 626, 0.2);
  }
  box(545, 572, 548, 598, 0.58, mat(0x6f7270, { rough: 0.5, metal: 0.3 }), { layer: 'tall', y0: 1.25, solid: false }); // tablero eléctrico
  // Lámparas: globos de vidrio y dos grandes lámparas blancas de pétalos junto al ventanal
  const glass = mat(0xf3eee4, { opacity: 0.55, rough: 0.12, emissive: 0xffe6c2, ei: 0.35 });
  const bulb = mat(0xffffff, { emissive: 0xffd9a0, ei: 3 });
  for (const [x, y, drop] of [
    [590, 425, 1.0],
    [590, 500, 1.0],
    [735, 405, 0.8],
    [810, 398, 0.75],
    [885, 405, 0.95],
  ]) {
    const top = vY(vB, X(x)), yb = top - drop;
    const g = piece(x, y, 0, 'ceil');
    rod(g, V3(0, top, 0), V3(0, yb + 0.13, 0), 0.005, steelBlack);
    part(g, new THREE.SphereGeometry(0.13, 24, 16), glass, 0, yb, 0);
    part(g, new THREE.SphereGeometry(0.035, 10, 8), bulb, 0, yb, 0);
  }
  const petal = mat(0xfaf7f0, { rough: 0.55, emissive: 0xfff1dc, ei: 0.35, side: THREE.DoubleSide });
  for (const [x, y] of [
    [690, 612],
    [882, 560],
  ]) {
    const top = vY(vB, X(x)), r = 0.34, yb = top - 0.85;
    const geo = new THREE.SphereGeometry(r, 64, 28);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
      const a = Math.atan2(pz, px) + (py / r) * 1.4;
      const k = 1 + 0.12 * Math.abs(Math.sin(a * 6));
      p.setXYZ(i, px * k, py * 0.9, pz * k);
    }
    geo.computeVertexNormals();
    const g = piece(x, y, 0, 'ceil');
    rod(g, V3(0, top, 0), V3(0, yb + r * 0.9, 0), 0.005, steelBlack);
    part(g, geo, petal, 0, yb, 0);
    part(g, new THREE.SphereGeometry(0.06, 10, 8), bulb, 0, yb, 0);
  }

  /* ---------- Zoclos y sombras de contacto al pie de los muros ---------- */
  const contactM = new THREE.MeshBasicMaterial({ map: contactTex(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, color: 0x000000 });
  contactM.color.set(0x2a2418);
  /** Tramo de muro (cara interior) de (x1,y1) a (x2,y2) en px; (nx,ny): hacia dónde queda el cuarto. */
  function skirting(x1: number, y1: number, x2: number, y2: number, nx: number, ny: number, color: number) {
    const len = Math.hypot(x2 - x1, y2 - y1) / PX, depth = 0.38;
    const g = new THREE.PlaneGeometry(len, depth);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, contactM);
    const cx = X((x1 + x2) / 2) + nx * (depth / 2), cz = Z((y1 + y2) / 2) + ny * (depth / 2);
    m.position.set(cx, 0.004, cz);
    m.rotation.y = Math.atan2(-ny, nx) + Math.PI / 2;
    m.renderOrder = 1;
    groups.base.add(m);
    // zoclo
    const zx1 = Math.min(x1, x2) + (nx < 0 ? -0.6 : 0), zx2 = Math.max(x1, x2) + (nx > 0 ? 0.6 : 0);
    const zy1 = Math.min(y1, y2) + (ny < 0 ? -0.6 : 0), zy2 = Math.max(y1, y2) + (ny > 0 ? 0.6 : 0);
    box(zx1, zy1, zx2, zy2, 0.08, mat(color, { rough: 0.5 }), { layer: 'tall', solid: false, pick: false });
  }
  const zWhite = 0xf3ecdd, zTile = 0xe4dbc8;
  skirting(56, 195, 500, 195, 0, 1, zWhite); // estudio
  skirting(45, 206, 45, 632, 1, 0, zWhite);
  skirting(535, 195, 535, 235, -1, 0, zWhite);
  skirting(535, 305, 535, 631, -1, 0, zWhite);
  skirting(545, 195, 596, 195, 0, 1, zTile); // pasillo
  skirting(602, 195, 680, 195, 0, 1, zTile);
  skirting(684, 195, 895, 195, 0, 1, zTile);
  skirting(545, 195, 545, 235, 1, 0, zTile);
  skirting(545, 305, 545, 335, 1, 0, zTile);
  skirting(640, 335, 895, 335, 0, -1, zTile);
  skirting(545, 345, 562, 345, 0, 1, zTile); // barra
  skirting(624, 345, 905, 345, 0, 1, zTile);
  skirting(545, 345, 545, 643, 1, 0, zTile);
  skirting(905, 377, 905, 470, -1, 0, zTile);
  skirting(905, 470, 935, 470, 0, 1, zTile);
  skirting(935, 470, 935, 526, -1, 0, zTile);
  skirting(935, 572, 935, 643, -1, 0, zTile);
  // Cielo y azotea vecina detrás del ventanal (solo se ve caminando)
  {
    const g = new THREE.PlaneGeometry(60, 18);
    g.rotateY(Math.PI);
    add(g, new THREE.MeshBasicMaterial({ map: skyTex(), toneMapped: false }), 'ceil', 0, 4, Z(1100), false);
  }

  /* ---------- Zonas ---------- */
  const zoneRects: Record<ZoneId, [number, number, number, number]> = {
    estudio: [40, 190, 540, 648],
    vestidores: [540, 190, 960, 340],
    barra: [540, 340, 960, 648],
  };
  const zoneOf = (x: number, z: number): ZoneId | null => {
    const px = x * PX + 500, py = z * PX + 419;
    for (const id of Object.keys(zoneRects) as ZoneId[]) {
      const [a, b, c, d] = zoneRects[id];
      if (px >= a && px <= c && py >= b && py <= d) return id;
    }
    return null;
  };
  const labelAnchor: Record<ZoneId, THREE.Vector3> = {
    estudio: new THREE.Vector3(X(290), 0.1, Z(420)),
    vestidores: new THREE.Vector3(X(750), 1.6, Z(265)),
    barra: new THREE.Vector3(X(770), 0.1, Z(510)),
  };
  // Dónde aparece la persona al entrar a cada área (px) y hacia dónde mira
  const entries: Record<ZoneId, { x: number; y: number; yaw: number }> = {
    barra: { x: 612, y: 612, yaw: -0.45 },
    vestidores: { x: 575, y: 300, yaw: -Math.PI / 2 },
    estudio: { x: 500, y: 290, yaw: 1.9 },
  };

  /* ---------- Rejilla de navegación (A*) ---------- */
  const G = 0.15, R = 0.24;
  const gx0 = X(40), gz0 = Z(190);
  const cols = Math.ceil((X(960) - gx0) / G), rows = Math.ceil((Z(648) - gz0) / G);
  const blocked = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const x = gx0 + (i + 0.5) * G, z = gz0 + (j + 0.5) * G;
      let b = x < gx0 + R + 0.1 || x > X(960) - R - 0.1 || z < gz0 + R + 0.1 || z > Z(648) - R - 0.1 ? 1 : 0;
      if (!b)
        for (const [a, c, d, e] of solids)
          if (x > a - R && x < d + R && z > c - R && z < e + R) {
            b = 1;
            break;
          }
      blocked[j * cols + i] = b;
    }
  const cellOf = (x: number, z: number) => {
    const i = Math.floor((x - gx0) / G), j = Math.floor((z - gz0) / G);
    return i < 0 || j < 0 || i >= cols || j >= rows ? -1 : j * cols + i;
  };
  const free = (x: number, z: number) => {
    const c = cellOf(x, z);
    return c >= 0 && !blocked[c];
  };
  const cellPt = (c: number) => new THREE.Vector2(gx0 + ((c % cols) + 0.5) * G, gz0 + (Math.floor(c / cols) + 0.5) * G);
  function nearestFree(x: number, z: number, maxR = 1.5) {
    if (free(x, z)) return new THREE.Vector2(x, z);
    const ci = Math.floor((x - gx0) / G), cj = Math.floor((z - gz0) / G);
    let best: THREE.Vector2 | null = null, bd = Infinity;
    const n = Math.ceil(maxR / G);
    for (let dj = -n; dj <= n; dj++)
      for (let di = -n; di <= n; di++) {
        const i = ci + di, j = cj + dj;
        if (i < 0 || j < 0 || i >= cols || j >= rows || blocked[j * cols + i]) continue;
        const d = di * di + dj * dj;
        if (d < bd) {
          bd = d;
          best = cellPt(j * cols + i);
        }
      }
    return best;
  }
  function lineFree(a: THREE.Vector2, b: THREE.Vector2) {
    const d = a.distanceTo(b), n = Math.ceil(d / (G * 0.5));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      if (!free(lerp(a.x, b.x, t), lerp(a.y, b.y, t))) return false;
    }
    return true;
  }
  const gScore = new Float32Array(cols * rows);
  const fScore = new Float32Array(cols * rows);
  const came = new Int32Array(cols * rows);
  function findPath(from: THREE.Vector2, to: THREE.Vector2): THREE.Vector2[] | null {
    const s = cellOf(from.x, from.y), g = cellOf(to.x, to.y);
    if (s < 0 || g < 0 || blocked[g]) return null;
    if (lineFree(from, to)) return [to.clone()];
    gScore.fill(Infinity);
    came.fill(-1);
    const gi = g % cols, gj = Math.floor(g / cols);
    const h = (c: number) => {
      const dx = Math.abs((c % cols) - gi), dy = Math.abs(Math.floor(c / cols) - gj);
      return dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy);
    };
    gScore[s] = 0;
    fScore[s] = h(s);
    const open = new Heap(fScore);
    open.push(s);
    const closed = new Uint8Array(cols * rows);
    let found = false;
    while (open.size) {
      const c = open.pop();
      if (closed[c]) continue;
      if (c === g) {
        found = true;
        break;
      }
      closed[c] = 1;
      const ci = c % cols, cj = Math.floor(c / cols);
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const i = ci + di, j = cj + dj;
          if (i < 0 || j < 0 || i >= cols || j >= rows) continue;
          const n = j * cols + i;
          if (blocked[n] || closed[n]) continue;
          if (di && dj && (blocked[cj * cols + i] || blocked[j * cols + ci])) continue;
          const ng = gScore[c] + (di && dj ? Math.SQRT2 : 1);
          if (ng < gScore[n]) {
            gScore[n] = ng;
            fScore[n] = ng + h(n);
            came[n] = c;
            open.push(n);
          }
        }
    }
    if (!found) return null;
    const cells: THREE.Vector2[] = [];
    for (let c = g; c !== -1 && c !== s; c = came[c]) cells.unshift(cellPt(c));
    cells[cells.length - 1] = to.clone();
    // Suaviza: salta a la esquina visible más lejana
    const out: THREE.Vector2[] = [];
    let cur = from.clone();
    let k = 0;
    while (k < cells.length) {
      let far = k;
      for (let m = cells.length - 1; m > k; m--)
        if (lineFree(cur, cells[m])) {
          far = m;
          break;
        }
      out.push(cells[far]);
      cur = cells[far];
      k = far + 1;
    }
    return out;
  }

  /* ---------- Unir piezas fijas ---------- */
  // Cada mueble está hecho de muchas piezas y dibujarlas una por una (y otra vez en cada espejo) es lo que más pesa.
  // Las que comparten material se juntan en una sola malla por capa. Las originales quedan ocultas, solo para el clic.
  function mergeStatic(group: THREE.Group) {
    group.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
    const others = Object.values(groups).filter((g) => g !== group);
    const buckets = new Map<string, { m: THREE.Material; cast: boolean; recv: boolean; geos: THREE.BufferGeometry[]; meshes: THREE.Mesh[] }>();
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh instanceof Reflector || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
      for (let a = mesh.parent; a && a !== group; a = a.parent) if (others.includes(a as THREE.Group)) return;
      const m = mesh.material as THREE.Material;
      if (Array.isArray(mesh.material) || m.transparent || mesh.renderOrder !== 0 || !mesh.visible) return;
      const rel = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
      if (rel.determinant() <= 0) return;
      const geo = mesh.geometry;
      const attrs = Object.keys(geo.attributes).sort().join(',');
      const key = `${m.uuid}|${mesh.castShadow}|${mesh.receiveShadow}|${geo.index ? 'i' : 'n'}|${attrs}`;
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { m, cast: mesh.castShadow, recv: mesh.receiveShadow, geos: [], meshes: [] }));
      const g = geo.clone();
      g.morphAttributes = {};
      g.clearGroups();
      g.applyMatrix4(rel);
      b.geos.push(g);
      b.meshes.push(mesh);
    });
    for (const b of buckets.values()) {
      if (b.meshes.length < 2) continue;
      const merged = mergeGeometries(b.geos, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, b.m);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = b.recv;
      group.add(mesh);
      for (const o of b.meshes) o.visible = false;
    }
  }
  mergeStatic(groups.base);
  mergeStatic(groups.tall);
  mergeStatic(groups.ceil);

  /* ---------- Marcas en el piso ---------- */
  const cursor = new THREE.Group();
  {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.25, 48), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false }));
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.05, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }));
    const disc = new THREE.Mesh(new THREE.CircleGeometry(0.2, 48), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.18, depthWrite: false }));
    for (const m of [ring, dot, disc]) {
      m.rotation.x = -Math.PI / 2;
      cursor.add(m);
    }
    cursor.position.y = 0.012;
    cursor.visible = false;
    scene.add(cursor);
  }
  const spotMeshes: THREE.Mesh[] = [];
  const spotMat = new THREE.MeshBasicMaterial({ color: 0xb1b778, transparent: true, opacity: 0.95, depthWrite: false });
  const spotHot = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1, depthWrite: false });
  for (const s of opts.spots) {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.26, 0.32, 48), spotMat);
    const fill = new THREE.Mesh(new THREE.CircleGeometry(0.26, 48), new THREE.MeshBasicMaterial({ color: 0xb1b778, transparent: true, opacity: 0.22, depthWrite: false }));
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.07, 24), spotMat);
    for (const m of [ring, fill, dot]) {
      m.rotation.x = -Math.PI / 2;
      g.add(m);
    }
    const hit = new THREE.Mesh(new THREE.CircleGeometry(0.4, 24), new THREE.MeshBasicMaterial({ visible: false }));
    hit.rotation.x = -Math.PI / 2;
    hit.userData.spot = s;
    hit.userData.ring = ring;
    g.add(hit);
    spotMeshes.push(hit);
    const p = nearestFree(X(s.x), Z(s.y)) ?? new THREE.Vector2(X(s.x), Z(s.y));
    g.position.set(p.x, 0.015, p.y);
    s.x = p.x * PX + 500;
    s.y = p.y * PX + 419;
    scene.add(g);
  }

  /* Puntos para caminar: al tocar el piso se va al punto más cercano, no a cualquier lugar */
  const navPts: THREE.Vector2[] = [];
  let navMarks: THREE.Group;
  {
    const start = nearestFree(X(entries.barra.x), Z(entries.barra.y))!;
    const roomy = (x: number, z: number) => [[0, 0], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]].every(([dx, dz]) => free(x + dx, z + dz));
    const STEP = 2.2;
    for (let r = 0, z = gz0 + 0.6; z < Z(648) - 0.4; z += STEP * 0.87, r++)
      for (let x = gx0 + 0.6 + (r % 2) * STEP * 0.5; x < X(960) - 0.4; x += STEP) {
        if (!roomy(x, z)) continue;
        const p = new THREE.Vector2(x, z);
        if (opts.spots.some((sp) => p.distanceTo(new THREE.Vector2(X(sp.x), Z(sp.y))) < 1.0)) continue;
        if (!findPath(start, p)) continue;
        navPts.push(p);
      }
    // Relleno: pasillos y rincones angostos que la rejilla no alcanzó
    const near = (p: THREE.Vector2, d: number) =>
      navPts.some((q) => q.distanceTo(p) < d) || opts.spots.some((sp) => p.distanceTo(new THREE.Vector2(X(sp.x), Z(sp.y))) < d);
    for (let z = gz0 + 0.3; z < Z(648); z += 0.5)
      for (let x = gx0 + 0.3; x < X(960); x += 0.5) {
        const p = new THREE.Vector2(x, z);
        if (!free(x, z) || near(p, 1.7) || !findPath(start, p)) continue;
        const c = nearestFree(x, z)!;
        if (![[0.25, 0], [-0.25, 0], [0, 0.25], [0, -0.25]].every(([dx, dz]) => free(x + dx, z + dz))) continue;
        navPts.push(c);
      }
    const geo = new THREE.RingGeometry(0.13, 0.165, 40);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false });
    // Sombra suave debajo para que se vean también sobre el piso blanco de la barra
    const backGeo = new THREE.CircleGeometry(0.2, 40);
    backGeo.rotateX(-Math.PI / 2);
    const back = new THREE.InstancedMesh(backGeo, new THREE.MeshBasicMaterial({ color: 0x1c1e15, transparent: true, opacity: 0.16, depthWrite: false }), navPts.length);
    const marks = new THREE.InstancedMesh(geo, mat, navPts.length);
    const m4 = new THREE.Matrix4();
    navPts.forEach((p, i) => {
      back.setMatrixAt(i, m4.makeTranslation(p.x, 0.012, p.y));
      marks.setMatrixAt(i, m4.makeTranslation(p.x, 0.013, p.y));
    });
    back.renderOrder = 1;
    marks.renderOrder = 2;
    navMarks = new THREE.Group();
    navMarks.add(back, marks);
    scene.add(navMarks);
  }
  /** Punto para caminar más cercano a donde se tocó (fotos incluidas) */
  function nearestNav(p: THREE.Vector2, maxD = 2.5) {
    let best: THREE.Vector2 | null = null, bd = maxD;
    for (const q of navPts) {
      const d = q.distanceTo(p);
      if (d < bd) (bd = d), (best = q);
    }
    for (const sp of opts.spots) {
      const q = new THREE.Vector2(X(sp.x), Z(sp.y)), d = q.distanceTo(p);
      if (d < bd) (bd = d), (best = q);
    }
    return best;
  }

  /* ---------- Estado ---------- */
  let mode: Mode = 'aerea';
  let t = 0; // 0 = aérea, 1 = recorrido
  let tFrom = 0, tTo = 0, tStart = 0, tDur = 1;
  const orbit = { theta: -0.5, phi: 0.9, dist: 30, tDist: 30 };
  const me = { pos: new THREE.Vector2(X(612), Z(612)), yaw: -0.45, pitch: -0.08 };
  let path: THREE.Vector2[] = [];
  let zone: ZoneId | null = null;
  let spotNear: Spot | null = null;
  const keys = new Set<string>();
  const joy = { x: 0, y: 0 };
  let paused = false;
  /* Modo video (portada): la cámara recorre sola tomas fijas, sin controles */
  type Shot =
    | { z: ZoneId; a: [number, number, number]; b: [number, number, number]; pitch: number; air?: undefined }
    | { z?: undefined; air: { th: [number, number]; phi: [number, number]; k: [number, number] } };
  const SHOT_S = 6.5, FADE_S = 0.45;
  const SHOTS: Shot[] = [
    { air: { th: [-0.9, -0.4], phi: [0.72, 0.62], k: [1.32, 1.14] } },
    { z: 'barra', a: [620, 615, -0.55], b: [676, 566, -0.8], pitch: -0.06 },
    { z: 'barra', a: [668, 520, 1.15], b: [648, 452, 1.42], pitch: -0.1 },
    { z: 'barra', a: [712, 520, -1.15], b: [800, 508, -1.38], pitch: -0.05 },
    { air: { th: [0.5, 1.0], phi: [0.6, 0.7], k: [1.14, 1.28] } },
    { z: 'vestidores', a: [884, 300, 1.42], b: [806, 296, 1.52], pitch: -0.04 },
    { z: 'vestidores', a: [700, 304, -1.1], b: [752, 292, -0.85], pitch: -0.08 },
    { z: 'estudio', a: [505, 300, 1.8], b: [400, 350, 1.62], pitch: -0.04 },
    { z: 'estudio', a: [110, 585, -0.45], b: [190, 548, -0.7], pitch: -0.02 },
    { z: 'estudio', a: [240, 440, 1.57], b: [160, 448, 1.57], pitch: 0.02 },
  ];
  let cine: { shots: Shot[]; t0: number } | null = null;
  let W = 1, H = 1, portrait = false, fitDist = 30;

  function resize() {
    W = host.clientWidth || innerWidth;
    H = host.clientHeight || innerHeight;
    portrait = W / H < 0.95;
    renderer.setSize(W, H, false);
    composer?.setPixelRatio(renderer.getPixelRatio());
    composer?.setSize(W, H);
    const pr = renderer.getPixelRatio() * (cine && !rec ? 0.4 : mirrorRes());
    for (const r of reflectors) r.getRenderTarget().setSize(Math.round(W * pr), Math.round(H * pr));
    camera.aspect = W / H;
    const tan = Math.tan(THREE.MathUtils.degToRad(36 / 2));
    const spanW = portrait ? 11 : 20, spanH = portrait ? 20 : 11;
    fitDist = Math.max(spanH / 0.8, spanW / camera.aspect / 0.92) / (2 * tan);
    orbit.tDist = clamp(orbit.tDist, fitDist * 0.45, fitDist * 1.4);
    camera.updateProjectionMatrix();
    requestDraw();
  }

  /* ---------- Cámara ---------- */
  const aerialPos = new THREE.Vector3(), aerialQ = new THREE.Quaternion();
  const walkPos = new THREE.Vector3(), walkQ = new THREE.Quaternion();
  const tmpM = new THREE.Matrix4(), tmpV = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  function poses() {
    const th = orbit.theta + (portrait ? Math.PI / 2 : 0);
    const tgt = tmpV.set(0, 0, 0.4);
    aerialPos.set(
      tgt.x + orbit.dist * Math.sin(orbit.phi) * Math.sin(th),
      tgt.y + orbit.dist * Math.cos(orbit.phi),
      tgt.z + orbit.dist * Math.sin(orbit.phi) * Math.cos(th)
    );
    tmpM.lookAt(aerialPos, tgt, up);
    aerialQ.setFromRotationMatrix(tmpM);
    walkPos.set(me.pos.x, EYE, me.pos.y);
    euler.set(me.pitch, me.yaw, 0);
    walkQ.setFromEuler(euler);
  }

  function setMode(m: Mode, z?: ZoneId, instant = false) {
    if (m === 'recorrido' && z) {
      const e = entries[z];
      const p = nearestFree(X(e.x), Z(e.y))!;
      if (mode === 'recorrido' && t > 0.99) {
        if (zoneOf(me.pos.x, me.pos.y) !== z) walkTo(p, e.yaw);
      } else {
        me.pos.copy(p);
        me.yaw = e.yaw;
        me.pitch = -0.08;
        path = [];
      }
    }
    if (m === mode && !instant) return;
    mode = m;
    tFrom = t;
    tTo = m === 'recorrido' ? 1 : 0;
    tStart = performance.now();
    tDur = instant || reduce ? 1 : 1700;
    if (instant || reduce) t = tTo;
    cursor.visible = false;
    opts.onMode?.(m);
  }

  let arriveYaw: number | null = null;
  function walkTo(target: THREE.Vector2, yawAtEnd?: number) {
    const goal = nearestFree(target.x, target.y);
    if (!goal) return false;
    const p = findPath(me.pos, goal);
    if (!p) return false;
    path = p;
    arriveYaw = yawAtEnd ?? null;
    return true;
  }
  function tryMove(dx: number, dz: number) {
    const nx = me.pos.x + dx, nz = me.pos.y + dz;
    if (free(nx, nz)) me.pos.set(nx, nz);
    else if (free(nx, me.pos.y)) me.pos.x = nx;
    else if (free(me.pos.x, nz)) me.pos.y = nz;
  }

  /* ---------- Entrada (mouse / touch) ---------- */
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const el = renderer.domElement;
  const ptrs = new Map<number, { x: number; y: number }>();
  let down: { x: number; y: number; moved: boolean } | null = null;
  let pinch0 = 0, pinchDist0 = 0;
  function setNdc(e: { clientX: number; clientY: number }) {
    const r = el.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
  }
  function floorHit(e: { clientX: number; clientY: number }) {
    setNdc(e);
    const s = ray.intersectObjects(spotMeshes, false)[0];
    if (s && t > 0.5) return { spot: s.object.userData.spot as Spot, point: null };
    const h = ray.intersectObjects(pickables, false)[0];
    if (!h) return null;
    return { spot: null, point: new THREE.Vector2(h.point.x, h.point.z) };
  }
  let hoverSpot: THREE.Mesh | null = null;
  el.addEventListener('pointerdown', (e) => {
    if (cine) return;
    e.preventDefault(); // evita que el navegador empiece a seleccionar o arrastrar la página
    el.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) down = { x: e.clientX, y: e.clientY, moved: false };
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      pinchDist0 = Math.hypot(a.x - b.x, a.y - b.y);
      pinch0 = orbit.tDist;
      if (down) down.moved = true;
    }
    opts.onInteract?.();
  });
  el.addEventListener('pointermove', (e) => {
    if (cine) return;
    const prev = ptrs.get(e.pointerId);
    if (prev) {
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      prev.x = e.clientX;
      prev.y = e.clientY;
      if (ptrs.size === 2) {
        const [a, b] = [...ptrs.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (mode === 'aerea') orbit.tDist = clamp((pinch0 * pinchDist0) / Math.max(d, 1), fitDist * 0.45, fitDist * 1.4);
        return;
      }
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) down.moved = true;
      if (down?.moved) {
        if (mode === 'recorrido') {
          const k = (camera.fov / H) * (Math.PI / 180) * 1.1;
          me.yaw += dx * k;
          me.pitch = clamp(me.pitch + dy * k, -0.9, 0.7);
          path.length && (arriveYaw = null);
        } else {
          orbit.theta -= dx * 0.006;
          orbit.phi = clamp(orbit.phi - dy * 0.004, 0.12, 1.25);
        }
        cursor.visible = false;
      }
      return;
    }
    // Hover (mouse)
    if (e.pointerType !== 'mouse' || mode !== 'recorrido' || t < 0.99) return;
    const h = floorHit(e);
    if (hoverSpot) (hoverSpot.userData.ring as THREE.Mesh).material = spotMat;
    hoverSpot = null;
    if (h?.spot) {
      hoverSpot = spotMeshes.find((m) => m.userData.spot === h.spot) ?? null;
      if (hoverSpot) (hoverSpot.userData.ring as THREE.Mesh).material = spotHot;
      cursor.visible = false;
      el.style.cursor = 'pointer';
    } else if (h?.point) {
      const p = nearestNav(h.point);
      cursor.visible = !!p;
      if (p) cursor.position.set(p.x, 0.012, p.y);
      el.style.cursor = p ? 'pointer' : '';
    } else {
      cursor.visible = false;
      el.style.cursor = '';
    }
  });
  const endPtr = (e: PointerEvent) => {
    ptrs.delete(e.pointerId);
    if (ptrs.size || !down) return;
    const wasClick = !down.moved;
    down = null;
    if (!wasClick) return;
    const h = floorHit(e);
    if (!h) return;
    if (mode === 'recorrido') {
      if (h.spot) walkTo(new THREE.Vector2(X(h.spot.x), Z(h.spot.y)));
      else if (h.point) {
        const p = nearestNav(h.point);
        if (p) walkTo(p);
      }
    } else if (h.point) {
      // Desde la vista aérea: baja a ese punto
      const p = nearestFree(h.point.x, h.point.y, 2);
      if (!p) return;
      const z = zoneOf(p.x, p.y);
      me.pos.copy(p);
      me.yaw = z ? entries[z].yaw : 0;
      me.pitch = -0.08;
      path = [];
      setMode('recorrido');
    }
  };
  el.addEventListener('pointerup', endPtr);
  const dropPtr = (e: PointerEvent) => {
    ptrs.delete(e.pointerId);
    if (!ptrs.size) down = null;
  };
  el.addEventListener('pointercancel', dropPtr);
  el.addEventListener('lostpointercapture', dropPtr);
  for (const ev of ['dragstart', 'selectstart', 'contextmenu'] as const) host.addEventListener(ev, (e) => e.preventDefault());
  el.addEventListener('pointerleave', () => (cursor.visible = false));
  // Mismo caso en el lienzo: sin esto, doble toque o pellizco agrandan la página en vez de mover la cámara.
  // En el video de la portada (cine) no, para que la página siga haciendo scroll.
  const noNativeCanvas = (e: TouchEvent) => !cine && e.cancelable && e.preventDefault();
  for (const ev of ['touchstart', 'touchmove'] as const) el.addEventListener(ev, noNativeCanvas, { passive: false });
  el.addEventListener(
    'wheel',
    (e) => {
      if (cine) return;
      e.preventDefault();
      opts.onInteract?.();
      if (mode === 'aerea') orbit.tDist = clamp(orbit.tDist * (1 + e.deltaY * 0.0012), fitDist * 0.45, fitDist * 1.4);
      else if (t > 0.99) {
        // rueda / touchpad: avanzar o retroceder
        const step = clamp(-e.deltaY * 0.004, -0.6, 0.6);
        const f = new THREE.Vector2(-Math.sin(me.yaw), -Math.cos(me.yaw));
        path = [];
        tryMove(f.x * step, f.y * step);
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) me.yaw -= e.deltaX * 0.003;
      }
    },
    { passive: false }
  );
  const onKey = (e: KeyboardEvent) => {
    if (paused || cine || (e.target as HTMLElement)?.closest?.('input, textarea')) return;
    // Con ⌘/Ctrl/Alt el navegador no avisa al soltar la tecla: se limpiaría nunca y la persona avanzaría sola
    if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Meta' || e.key === 'Control' || e.key === 'Alt') {
      keys.clear();
      return;
    }
    const k = e.key.toLowerCase();
    if (!['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) return;
    if (e.type === 'keydown') {
      keys.add(k);
      opts.onInteract?.();
      e.preventDefault();
    } else keys.delete(k);
  };
  addEventListener('keydown', onKey);
  addEventListener('keyup', onKey);
  const releaseAll = () => {
    keys.clear();
    joy.x = joy.y = 0;
    ptrs.clear();
    down = null;
    opts.joystick?.querySelector<HTMLElement>('[data-knob]')?.style.setProperty('transform', '');
  };
  addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => document.hidden && releaseAll());

  // Joystick: arriba/abajo camina, izquierda/derecha gira
  if (opts.joystick) {
    const j = opts.joystick;
    const knob = j.querySelector<HTMLElement>('[data-knob]');
    let jid = -1;
    const setJ = (e: PointerEvent) => {
      const r = j.getBoundingClientRect();
      let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      let y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
      const m = Math.hypot(x, y);
      if (m > 1) {
        x /= m;
        y /= m;
      }
      joy.x = Math.abs(x) < 0.12 ? 0 : x;
      joy.y = Math.abs(y) < 0.12 ? 0 : y;
      if (knob) knob.style.transform = `translate(${x * 32}px, ${y * 32}px)`;
    };
    j.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      jid = e.pointerId;
      j.setPointerCapture(e.pointerId);
      setJ(e);
      opts.onInteract?.();
      if (mode !== 'recorrido') setMode('recorrido', zone ?? 'barra');
    });
    j.addEventListener('pointermove', (e) => e.pointerId === jid && setJ(e));
    // Safari en iPhone: tocar dos veces y arrastrar hace zoom a la página (y touch-action no lo evita).
    // Cancelar los toques nativos del joystick lo impide; los pointer events siguen funcionando.
    const noNative = (e: TouchEvent) => e.cancelable && e.preventDefault();
    for (const ev of ['touchstart', 'touchmove', 'touchend'] as const) j.addEventListener(ev, noNative, { passive: false });
    const rel = () => {
      jid = -1;
      joy.x = joy.y = 0;
      if (knob) knob.style.transform = '';
    };
    j.addEventListener('pointerup', rel);
    j.addEventListener('pointercancel', rel);
    j.addEventListener('lostpointercapture', rel);
  }

  /* ---------- Loop ---------- */
  const proj = new THREE.Vector3();
  let last = performance.now();
  let lastPose = '';
  let lastDraw = 0, shadowT = -1;
  let drawKey = '', lastFull = 0, lastRender = 0, fAcc = 0, fN = 0;
  let rec = false; // grabando el video de la portada: máxima calidad cuadro por cuadro
  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (paused || document.hidden) return;
    // El video de fondo va a 30 cuadros por segundo: se ve igual de fluido y gasta la mitad
    if (cine && !rec && now - lastDraw < 32) return;
    lastDraw = now;

    // Transición aérea ↔ recorrido
    if (t !== tTo) {
      const k = clamp((now - tStart) / tDur, 0, 1);
      t = lerp(tFrom, tTo, easeInOut(k));
      if (k >= 1) t = tTo;
    }
    orbit.dist += (orbit.tDist - orbit.dist) * Math.min(1, dt * 8);

    if (cine) {
      const n = cine.shots.length, el2 = (now - cine.t0) / 1000;
      const i = Math.floor(el2 / SHOT_S) % n, k = (el2 % SHOT_S) / SHOT_S;
      const sh = cine.shots[i], u = easeInOut(0.15 + k * 0.7);
      if (sh.air) {
        // Toma desde arriba: la maqueta gira despacio
        t = tFrom = tTo = 0;
        orbit.theta = lerp(sh.air.th[0], sh.air.th[1], u);
        orbit.phi = lerp(sh.air.phi[0], sh.air.phi[1], u);
        orbit.dist = orbit.tDist = fitDist * lerp(sh.air.k[0], sh.air.k[1], u);
      } else {
        t = tFrom = tTo = 1;
        me.pos.set(X(lerp(sh.a[0], sh.b[0], u)), Z(lerp(sh.a[1], sh.b[1], u)));
        me.yaw = sh.a[2] + angDiff(sh.a[2], sh.b[2]) * u;
        me.pitch = sh.pitch;
      }
      path = [];
      const ft = el2 % SHOT_S;
      el.style.opacity = clamp(Math.min(ft / FADE_S, (SHOT_S - ft) / FADE_S), 0, 1).toFixed(3);
    } else if (mode === 'recorrido' && t > 0.99) {
      const fwd = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0) - joy.y;
      const str = (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0);
      const turn = (keys.has('arrowleft') ? 1 : 0) - (keys.has('arrowright') ? 1 : 0) - joy.x;
      if (fwd || str || turn) path = [];
      me.yaw += turn * 1.7 * dt;
      if (fwd || str) {
        const sp = 2.0 * dt;
        const fx = -Math.sin(me.yaw), fz = -Math.cos(me.yaw);
        tryMove((fx * fwd + -fz * str) * sp, (fz * fwd + fx * str) * sp);
      }
      if (path.length) {
        const tgt = path[0];
        const d = me.pos.distanceTo(tgt);
        const sp = 2.3 * dt;
        if (d <= sp) {
          me.pos.copy(tgt);
          path.shift();
          if (!path.length && arriveYaw !== null) {
            /* gira al final */
          }
        } else {
          const dx = (tgt.x - me.pos.x) / d, dz = (tgt.y - me.pos.y) / d;
          me.pos.x += dx * sp;
          me.pos.y += dz * sp;
          // mira hacia donde camina si el giro es grande (al rodear muebles o cruzar puertas)
          const want = Math.atan2(-dx, -dz);
          const diff = angDiff(me.yaw, want);
          const remaining = d + path.slice(1).reduce((s, p, i, a) => s + p.distanceTo(i ? a[i - 1] : tgt), 0);
          if (Math.abs(diff) > 0.35 && remaining > 0.8) me.yaw += diff * Math.min(1, dt * 3.2);
          me.pitch += (-0.08 - me.pitch) * Math.min(1, dt * 2);
        }
      } else if (arriveYaw !== null) {
        const diff = angDiff(me.yaw, arriveYaw);
        me.yaw += diff * Math.min(1, dt * 3);
        if (Math.abs(diff) < 0.01) arriveYaw = null;
      }
    }

    // Área actual y punto de foto cercano
    const zNow = t > 0.5 ? zoneOf(me.pos.x, me.pos.y) : null;
    if (zNow !== zone) {
      zone = zNow;
      opts.onZone?.(zone);
    }
    let sNear: Spot | null = null;
    if (t > 0.99 && !path.length && !cine)
      for (const s of opts.spots) if (me.pos.distanceTo(new THREE.Vector2(X(s.x), Z(s.y))) < 0.45) sNear = s;
    if (sNear !== spotNear) {
      spotNear = sNear;
      opts.onSpot?.(spotNear);
    }

    // Cámara
    poses();
    const e = t;
    camera.position.lerpVectors(aerialPos, walkPos, e);
    camera.quaternion.slerpQuaternions(aerialQ, walkQ, e);
    // En la transición: sube un poco a media altura para "volar" hacia adentro
    camera.position.y += Math.sin(e * Math.PI) * 1.5;
    camera.fov = cine ? (e < 0.5 ? 36 : portrait ? 74 : 60) : lerp(36, coarse && portrait ? 75 : 68, e);
    camera.updateProjectionMatrix();
    groups.tall.scale.y = lerp(AERIAL_WALLS, 1, clamp((e - 0.2) / 0.6, 0, 1));
    groups.ceil.visible = e > 0.97;
    (scene.background as THREE.Color).lerpColors(BG_AERIAL, BG_WALK, clamp((e - 0.7) / 0.3, 0, 1));
    ground.visible = e < 0.95;
    for (const m of spotMeshes) m.parent!.visible = e > 0.9 && !cine;
    navMarks.visible = e > 0.9 && !cine;

    // Etiquetas (solo en aérea)
    const lop = clamp(1 - e * 4, 0, 1);
    for (const id of Object.keys(labels) as ZoneId[]) {
      const l = labels[id];
      proj.copy(labelAnchor[id]);
      proj.y *= groups.tall.scale.y;
      proj.project(camera);
      l.style.transform = `translate(${((proj.x * 0.5 + 0.5) * W).toFixed(1)}px, ${((-proj.y * 0.5 + 0.5) * H).toFixed(1)}px) translate(-50%, -50%)`;
      l.style.opacity = lop.toFixed(3);
      l.style.pointerEvents = lop > 0.5 ? 'auto' : 'none';
    }

    if (opts.onPose) {
      const key = `${me.pos.x.toFixed(2)}|${me.pos.y.toFixed(2)}|${me.yaw.toFixed(2)}`;
      if (key !== lastPose) {
        lastPose = key;
        opts.onPose(me.pos.x * PX + 500, me.pos.y * PX + 419, me.yaw);
      }
    }
    // Sin cambios desde el último cuadro: no se vuelve a dibujar (la compu descansa cuando no te mueves)
    const cp = camera.position, cq = camera.quaternion;
    const key = `${cp.x.toFixed(4)}|${cp.y.toFixed(4)}|${cp.z.toFixed(4)}|${cq.x.toFixed(5)}|${cq.y.toFixed(5)}|${cq.z.toFixed(5)}|${cq.w.toFixed(5)}|${camera.fov.toFixed(2)}|${cursor.visible ? cursor.position.x.toFixed(3) + ',' + cursor.position.z.toFixed(3) : '-'}|${hoverSpot?.id ?? ''}`;
    const moved = key !== drawKey;
    if (!moved && forceDraw <= 0 && !rec && now - lastFull < 1500) return;
    drawKey = key;
    lastFull = now;
    if (!moved && forceDraw > 0) forceDraw--;

    if (t !== shadowT) {
      renderer.shadowMap.needsUpdate = true;
      shadowT = t;
    }
    // Sombreado de contacto solo adentro, en calidad alta (en la vista aérea lejana casi no aporta)
    if (composer && qLevel === 0 && t > 0.5 && (!cine || rec)) composer.render();
    else renderer.render(scene, camera);

    // ¿Va lento? Se miden solo cuadros dibujados seguidos (mientras te mueves) y se baja la calidad si hace falta
    if (!cine && !rec) {
      const gap = now - lastRender;
      lastRender = now;
      if (gap < 250) {
        fAcc += gap;
        fN++;
      }
      if (fN >= 30) {
        const ms = fAcc / fN;
        fAcc = fN = 0;
        if (ms > 26 && qLevel < 2) {
          qLevel++;
          try {
            sessionStorage.setItem(QKEY, String(qLevel));
          } catch {}
          renderer.setPixelRatio(prWalk());
          resize();
        }
      }
    }
  }
  let raf = 0;
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();
  orbit.dist = orbit.tDist = fitDist;
  orbit.theta = portrait ? 0.42 : -0.5; // mismo ángulo con el que termina el plano del scroll
  raf = requestAnimationFrame(frame);

  return {
    setMode,
    /** Modo video para la portada: recorre sola las tomas (de un área o de todas). null = apagado. */
    cinematic(z: ZoneId | 'all' | null) {
      if (!z) {
        cine = null;
        el.style.opacity = '';
        el.style.touchAction = 'none';
        mode = 'aerea';
        t = tTo = tFrom = 0;
        // la vista aérea arranca en su encuadre normal, no en el de la última toma del video
        orbit.theta = -0.5;
        orbit.phi = 0.9;
        orbit.dist = orbit.tDist = clamp(30, fitDist * 0.45, fitDist * 1.4);
        renderer.setPixelRatio(prWalk());
        resize();
        return;
      }
      cine = { shots: z === 'all' ? SHOTS : SHOTS.filter((sh) => sh.z === z), t0: performance.now() };
      el.style.touchAction = 'pan-y';
      releaseAll();
      mode = 'recorrido';
      t = tTo = tFrom = 1;
      path = [];
      renderer.setPixelRatio(PR_CINE);
      resize();
    },
    /** Para grabar el video de la portada: calidad máxima y dibujo manual de cada cuadro. */
    record(on: boolean) {
      rec = on;
      renderer.setPixelRatio(on ? 1 : cine ? PR_CINE : prWalk());
      resize();
    },
    /** Dibuja exactamente el segundo `sec` del video (solo con record(true)). */
    renderAt(sec: number) {
      if (!cine) return;
      const now = performance.now();
      cine.t0 = now - sec * 1000;
      cancelAnimationFrame(raf);
      const p = paused;
      paused = false;
      frame(now);
      paused = p;
    },
    /** Duración de cada toma y su área (para sincronizar etiquetas con el video). */
    get shotList() {
      return { seconds: SHOT_S, zones: (cine?.shots ?? SHOTS).map((sh) => sh.z ?? null) };
    },
    /** Mueve el lienzo a otro contenedor (tarjeta ↔ pantalla completa). */
    setHost(next: HTMLElement) {
      if (next === host) return;
      host = next;
      next.appendChild(el);
      ro.disconnect();
      ro.observe(next);
      resize();
      if (!cine) orbit.dist = orbit.tDist = clamp(30, fitDist * 0.45, fitDist * 1.4);
    },
    get mode() { return mode; },
    get zone() { return zone; },
    /** Camina hacia un área (en recorrido) */
    goZone(z: ZoneId) {
      if (mode !== 'recorrido') return setMode('recorrido', z);
      const e = entries[z];
      walkTo(new THREE.Vector2(X(e.x), Z(e.y)), e.yaw);
    },
    /** Camina hacia un punto del plano (px), p. ej. desde el minimapa */
    goPx(px: number, py: number) {
      const p = new THREE.Vector2(X(px), Z(py));
      if (mode !== 'recorrido') {
        const f = nearestFree(p.x, p.y, 2);
        if (!f) return;
        me.pos.copy(f);
        path = [];
        setMode('recorrido');
      } else walkTo(p);
    },
    zoom(k: number) {
      orbit.tDist = clamp(orbit.tDist * k, fitDist * 0.45, fitDist * 1.4);
    },
    pause(p: boolean) {
      paused = p;
      requestDraw();
      if (p) releaseAll();
      if (!p) last = performance.now();
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      removeEventListener('keydown', onKey);
      removeEventListener('keyup', onKey);
      renderer.dispose();
    },
  };
}
