import {
  BoxGeometry, BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, CylinderGeometry, ExtrudeGeometry, Group, InstancedMesh, Material, MathUtils, Matrix4,
  Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, NoBlending, Path, PlaneGeometry, Shape, SRGBColorSpace, TubeGeometry, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface ServerModel {
  /** Centred on origin, 1 wide (x), 0.62 deep (z), about 0.17 tall (y); front panel faces +z, lid faces +y. */
  group: Group;
  /** Called every rendered frame; allocates nothing. */
  update(explode: number, focus: number, load: number): void;
  /** Height of the top of layer 0..3 (fractions blend) in group space for a given explode. */
  layerY(layer: number, explode: number): number;
}

type Metal = 'enamel' | 'ink' | 'steel';
const FINISH = {
  enamel: { color: '#1b5e4b', roughness: 0.5, metalness: 0.1, clearcoat: 0.25, clearcoatRoughness: 0.24 },
  ink: { color: '#0c2b24', roughness: 0.62, metalness: 0.1 },
  steel: { color: '#c3cec8', roughness: 0.32, metalness: 1 },
};
const AMBER = new Color('#ffb000');
const TAU = Math.PI * 2;

// Each layer owns a slice of the closed box and never leaves it, so nothing can clip when shut.
const SLICE = [[0.063, 0.085], [0.015, 0.063], [-0.019, 0.015], [-0.085, -0.019]];
const TOPS = [0.086, 0.057, 0, -0.022]; // the highest contents of each layer
const GAP = 0.277;
const FRONT = 0.285;

const { clamp, lerp, smoothstep, seededRandom } = MathUtils;

/** Distance opened between layer i and i + 1. The lid leads, the hardware follows. */
const gap = (i: number, explode: number) => GAP * smoothstep(explode, i * 0.12, 0.76 + i * 0.12);
const lift = (layer: number, e: number) => {
  const a = gap(0, e), b = gap(1, e), c = gap(2, e);
  return (a + b + c) / 2 - (layer > 0 ? a : 0) - (layer > 1 ? b : 0) - (layer > 2 ? c : 0);
};

/** Opacity fades to the page behind the canvas, never to the parts behind: the layer stays solid and sorted by depth. */
const fades = <T extends Material>(m: T) => {
  m.blending = NoBlending;
  m.premultipliedAlpha = true;
  return m;
};

/** A soft-edged block; hairline inlays stay plain boxes. */
const slab = (w: number, h: number, d: number, r = 0.003) => {
  const thin = Math.min(w, h, d);
  return thin <= 0.001 ? new BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, thin < 0.01 ? 1 : 2, Math.min(r, thin / 2.01));
};

function capsule<T extends Path>(p: T, x: number, y: number, w: number, h: number) {
  const r = w / 2, s = h / 2 - r;
  p.moveTo(x + r, y - s);
  p.lineTo(x + r, y + s);
  p.absarc(x, y + s, r, 0, Math.PI, false);
  p.lineTo(x - r, y - s);
  p.absarc(x, y - s, r, Math.PI, TAU, false);
  return p;
}

/** A flat plate in xy, softly bevelled, with holes cut through it. Its back sits at z = 0. */
function plate(w: number, h: number, depth: number, holes: Path[], bevel = 0.0012) {
  const x = w / 2 - bevel, y = h / 2 - bevel;
  const s = new Shape().moveTo(-x, -y).lineTo(x, -y).lineTo(x, y).lineTo(-x, y);
  s.holes.push(...holes);
  return new ExtrudeGeometry(s, { depth: depth - bevel, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, curveSegments: holes.length > 4 ? 3 : 40 });
}

class Layer {
  group = new Group();
  materials: Material[] = [];
  private parts: Record<Metal, BufferGeometry[]> = { enamel: [], ink: [], steel: [] };
  metal = {} as Record<Metal, MeshPhysicalMaterial>;

  constructor() {
    for (const k of Object.keys(FINISH) as Metal[]) this.metal[k] = this.material(new MeshPhysicalMaterial(FINISH[k]));
  }
  material<T extends Material>(m: T) {
    this.materials.push(fades(m));
    return m;
  }
  add(metal: Metal, geo: BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0) {
    if (rx) geo.rotateX(rx);
    if (ry) geo.rotateY(ry);
    const flat = geo.index ? geo.toNonIndexed() : geo;
    flat.deleteAttribute('uv');
    this.parts[metal].push(flat.translate(x, y, z));
  }
  build() {
    for (const k of Object.keys(this.parts) as Metal[]) {
      if (!this.parts[k].length) continue;
      const mesh = new Mesh(mergeGeometries(this.parts[k]), this.metal[k]);
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }
  /** Small parts that turn amber as `level` passes each one's `at`. */
  lights(geo: BufferGeometry, items: { x: number; y: number; z: number; turn?: number; sx?: number; sy?: number; off: string; at: number }[], soft = 0.04) {
    const material = this.material(new MeshStandardMaterial({ roughness: 0.85 }));
    material.onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * 0.45 * smoothstep(0.35, 1.0, vColor.r - vColor.b);');
    };
    const mesh = new InstancedMesh(geo, material, items.length);
    const off = items.map((i) => new Color(i.off));
    const m = new Matrix4(), c = new Color();
    items.forEach((i, n) => {
      mesh.setMatrixAt(n, m.makeRotationY(i.turn ?? 0).scale(new Vector3(i.sx ?? 1, i.sy ?? 1, 1)).setPosition(i.x, i.y, i.z));
      mesh.setColorAt(n, off[n]);
    });
    mesh.receiveShadow = true;
    this.group.add(mesh);
    let was = -1;
    const set = (level: number) => {
      if (level === was) return;
      was = level;
      for (let n = 0; n < items.length; n++) mesh.setColorAt(n, c.copy(off[n]).lerp(AMBER, clamp((level * (1 + soft) - items[n].at) / soft, 0, 1)));
      mesh.instanceColor!.needsUpdate = true;
    };
    return { mesh, set };
  }
}

/** The lid: a track diagram in inlaid blocks. The first seven runs are the route that lights. */
function agents(l: Layer) {
  l.add('enamel', slab(0.916, 0.0212, 0.595, 0.005), 0, 0.074, -0.0125);
  const y = 0.085;
  const runs = [
    [-0.4, 0, -0.3, 0], [-0.3, 0, -0.2, -0.1], [-0.2, -0.1, -0.04, -0.1], [-0.04, -0.1, 0.06, 0], [0.06, 0, 0.16, 0], [0.16, 0, 0.26, 0.1], [0.26, 0.1, 0.4, 0.1],
    [-0.3, 0, -0.1, 0], [-0.1, 0, 0.06, 0], [0.16, 0, 0.4, 0],
    [-0.2, -0.1, -0.1, -0.2], [-0.1, -0.2, 0.2, -0.2], [0.2, -0.2, 0.3, -0.1], [-0.04, -0.1, 0.3, -0.1], [0.3, -0.1, 0.4, -0.1],
    [-0.4, 0.1, -0.2, 0.1], [-0.2, 0.1, -0.1, 0], [-0.2, 0.1, 0, 0.1], [0, 0.1, 0.26, 0.1], [0, 0.1, 0.1, 0.2], [0.1, 0.2, 0.4, 0.2],
  ];
  const total = 1.17;
  let run = 0;
  const blocks = runs.flatMap(([x1, z1, x2, z2], r) => {
    const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz), n = Math.round(len / 0.04);
    const items = Array.from({ length: n }, (_, i) => {
      const t = (i + 0.5) / n;
      return { x: x1 + dx * t, y, z: z1 + dz * t, turn: -Math.atan2(dz, dx), sx: len / n - 0.005, off: '#c9d6cf', at: r < 7 ? (run + len * t) / total : 9 };
    });
    l.add('ink', slab(len + 0.012, 0.001, 0.014, 0.0005), (x1 + x2) / 2, y - 0.0002, (z1 + z2) / 2, 0, -Math.atan2(dz, dx));
    run += len;
    return items;
  });
  for (const x of [-0.435, 0.435]) for (const z of [-0.285, 0.26]) l.add('steel', new CylinderGeometry(0.007, 0.007, 0.002, 24), x, y, z);
  return l.lights(new BoxGeometry(1, 0.002, 0.0062), blocks);
}

function tray(l: Layer, i: number, floor: Metal = 'ink') {
  const [y0, y1] = SLICE[i], h = y1 - y0 - 0.0008, y = (y0 + y1) / 2;
  l.add(floor, slab(0.9, 0.005, 0.585), 0, y0 + 0.003, -0.0125);
  for (const s of [-1, 1]) l.add('enamel', slab(0.008, h, 0.585), s * 0.454, y, -0.0175);
  l.add('enamel', slab(0.916, h, 0.008), 0, y, -0.306);
  l.add('ink', new BoxGeometry(0.915, 0.004, 0.003), 0, y1, FRONT - 0.0135); // seals the seam above, so no light leaks through when shut
  return { h, y };
}

/** Document blades in four rows behind eight drive bays. Three of them are the paragraphs that matter. */
function retrieval(l: Layer) {
  const { h, y } = tray(l, 1);
  l.add('enamel', slab(0.916, h, 0.012), 0, y, FRONT - 0.006);
  for (let i = 0; i < 8; i++) {
    const x = (i - 3.5) * 0.1115;
    l.add('ink', slab(0.106, 0.037, 0.006, 0.002), x, y, FRONT + 0.001);
    l.add('enamel', slab(0.074, 0.029, 0.005, 0.002), x - 0.011, y, FRONT + 0.004);
    for (let k = -1; k < 2; k++) l.add('ink', slab(0.058, 0.0028, 0.001), x - 0.011, y + k * 0.0075, FRONT + 0.0066);
    l.add('steel', slab(0.011, 0.029, 0.007, 0.002), x + 0.0385, y, FRONT + 0.005);
  }
  const ROWS = 4, N = 76, picked = [26, N + 53, N * 2 + 38];
  for (let r = 0; r <= ROWS; r++) l.add('steel', slab(0.884, 0.014, 0.003, 0.001), 0, 0.027, -0.29 + r * 0.139);
  seededRandom(7);
  const blades = Array.from({ length: ROWS * N }, (_, n) => {
    const r = Math.floor(n / N), i = n % N, hit = picked.indexOf(n);
    const tall = hit < 0 ? 0.032 + seededRandom() * 0.004 : 0.036;
    const shade = ['#e6ede8', '#d3ded7', '#f8faf7', '#bccdc4'][Math.floor(seededRandom() * 4)];
    return { x: ((i + 0.5) / N - 0.5) * 0.876, y: 0.0205 + tall / 2, z: -0.2205 + r * 0.139, sy: tall, off: shade, at: hit < 0 ? 9 : hit * 0.25 };
  });
  const lights = l.lights(new BoxGeometry(0.0058, 1, 0.124), blades, 0.4);
  lights.mesh.castShadow = true;
  const { instanceMatrix } = lights.mesh;
  return (level: number) => {
    lights.set(level);
    for (const n of picked) instanceMatrix.array[n * 16 + 13] = blades[n].y + 0.05 * smoothstep(level, blades[n].at, blades[n].at + 0.5);
    instanceMatrix.needsUpdate = true;
  };
}

/** Memory cells. A row is one request, and rows grow at their own pace, the way a KV cache fills. */
function serving(l: Layer) {
  const { h, y } = tray(l, 2);
  l.add('enamel', slab(0.916, h, 0.012), 0, y, FRONT - 0.006);
  const COLS = 48, ROWS = 28;
  seededRandom(3);
  const pace = Array.from({ length: ROWS }, () => 0.55 + seededRandom() * 1.7);
  const cells = Array.from({ length: COLS * ROWS }, (_, n) => {
    const c = n % COLS, r = Math.floor(n / COLS);
    return { x: (c - 23.5) * 0.0172 + (Math.floor(c / 8) - 2.5) * 0.009, y: -0.0016, z: (r - 13.5) * 0.0186 + (Math.floor(r / 7) - 1.5) * 0.01 - 0.014, off: '#2f7a64', at: ((c + 0.5) / COLS) ** pace[r] };
  });
  l.add('steel', slab(0.888, 0.003, 0.564, 0.001), 0, -0.0085, -0.014);
  for (let c = 0; c < 6; c++) for (let r = 0; r < 4; r++) l.add('ink', slab(0.142, 0.006, 0.135, 0.002), (c - 2.5) * 0.1466, -0.0065, (r - 1.5) * 0.1402 - 0.014);
  const grid = l.lights(new BoxGeometry(0.0122, 0.004, 0.0136), cells);

  const lamps = Array.from({ length: 12 }, (_, i) => ({ x: 0.2 + i * 0.0195, y, z: FRONT + 0.0022, off: '#0a211c', at: (i + 0.5) / 12 }));
  for (const p of lamps) l.add('steel', new CylinderGeometry(0.0072, 0.0078, 0.003, 24), p.x, y, FRONT + 0.001, Math.PI / 2);
  const row = l.lights(new CylinderGeometry(0.005, 0.0054, 0.003, 20).rotateX(Math.PI / 2), lamps);
  for (let i = 0; i < 34; i++) l.add('ink', slab(0.003, 0.018, 0.001), -0.145 + i * 0.0088, y, FRONT + 0.0002);

  l.add('steel', slab(0.256, 0.0262, 0.004, 0.002), -0.302, y, FRONT + 0.001);
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 88;
  const g = canvas.getContext('2d')!;
  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const screen = new Mesh(new PlaneGeometry(0.25, 0.0215), l.material(new MeshBasicMaterial({ map, toneMapped: false })));
  screen.position.set(-0.302, y, FRONT + 0.0034);
  l.group.add(screen);
  let shown = -1;
  const draw = (lit: number) => {
    if (lit === shown) return;
    shown = lit;
    g.fillStyle = '#081d18';
    g.fillRect(0, 0, 1024, 88);
    for (let i = 0; i < 40; i++) {
      const bar = 16 + 40 * Math.abs(Math.sin(i * 0.9) * Math.cos(i * 0.37));
      g.fillStyle = i < lit ? '#ffb000' : '#2c6b58';
      g.fillRect(34 + i * 24, 72 - bar, 14, bar);
    }
    map.needsUpdate = true;
  };
  return (load: number) => { grid.set(load); row.set(load); draw(Math.round(load * 40)); };
}

/** Case bottom: grille, ears and handles in front, four GPUs behind it, power at the back. */
function hardware(l: Layer) {
  const { h, y } = tray(l, 3, 'enamel');
  const slots = Array.from({ length: 98 * 2 }, (_, i) => capsule(new Path(), ((i % 98) - 48.5) * 0.0088, i < 98 ? -0.0135 : 0.0135, 0.0046, 0.022));
  l.add('enamel', plate(0.916, h, 0.004, slots), 0, y, FRONT - 0.004);
  l.add('ink', slab(0.9, 0.06, 0.006), 0, y, FRONT - 0.0075);
  for (const s of [-1, 1]) {
    const holes = [-0.066, 0.066].map((v) => capsule(new Path(), s * 0.006, v, 0.011, 0.018));
    l.add('enamel', plate(0.0418, 0.169, 0.008, holes), s * 0.4791, 0, FRONT - 0.01);
    const grip = new CatmullRomCurve3([[-0.044, 0], [-0.044, 0.022], [-0.036, 0.03], [0.036, 0.03], [0.044, 0.022], [0.044, 0]].map(([v, z]) => new Vector3(s * 0.478, v, FRONT - 0.003 + z)), false, 'catmullrom', 0.2);
    l.add('steel', new TubeGeometry(grip, 40, 0.0052, 14), 0, 0, 0);
  }

  const floor = -0.0795, strips = [], fans: Mesh[] = [];
  const blades = mergeGeometries([
    new CylinderGeometry(0.02, 0.02, 0.012, 28).toNonIndexed(),
    ...Array.from({ length: 11 }, (_, i) => new BoxGeometry(0.05, 0.0014, 0.023).rotateX(0.62).translate(0.042, 0, 0).rotateY((i / 11) * TAU).toNonIndexed()),
  ]);
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.219, z = 0.085;
    l.add('ink', slab(0.2, 0.008, 0.36), x, floor + 0.004, z);
    for (let f = 0; f < 34; f++) l.add('steel', new BoxGeometry(0.0022, 0.034, 0.344), x + (f - 16.5) * 0.0056, floor + 0.025, z);
    // The shroud covers the middle, with the fan sunk in it; bare fins show in front and behind.
    const shroud = plate(0.2, 0.186, 0.014, [new Path().absarc(0, 0, 0.074, 0, TAU, false)]);
    l.add('enamel', shroud, x, floor + 0.0425, z, -Math.PI / 2);
    l.add('ink', new CylinderGeometry(0.0745, 0.0745, 0.001, 48), x, floor + 0.0425, z);
    l.add('steel', slab(0.2, 0.003, 0.006, 0.001), x, floor + 0.0435, z + 0.171);
    l.add('steel', slab(0.2, 0.003, 0.006, 0.001), x, floor + 0.0435, z - 0.171);
    const fan = new Mesh(blades, l.metal.enamel);
    fan.position.set(x, floor + 0.0505, z);
    fan.receiveShadow = true;
    fans.push(fan);
    l.add('steel', new CylinderGeometry(0.0145, 0.0155, 0.0012, 32), x, floor + 0.0568, z);
    for (let k = 0; k < 6; k++) strips.push({ x: x + (k - 2.5) * 0.017, y: floor + 0.0578, z: z + 0.084, off: '#0a211c', at: (k + i * 0.25) / 7 });
    // Two power leads from the supply.
    for (const dx of [-0.012, 0.012]) {
      const from = x * 0.55 + dx;
      l.add('ink', new TubeGeometry(new CatmullRomCurve3([new Vector3(from, floor + 0.026, -0.21), new Vector3(from, floor + 0.026, -0.18), new Vector3(x + dx, floor + 0.026, -0.12), new Vector3(x + dx, floor + 0.026, -0.08)]), 24, 0.0042, 10), 0, 0, 0);
    }
  }
  for (const s of [-1, 1]) {
    l.add('steel', slab(0.3, 0.05, 0.09, 0.004), s * 0.16, floor + 0.0265, -0.246);
    for (let k = 0; k < 16; k++) l.add('ink', slab(0.0035, 0.001, 0.05), s * 0.16 + (k - 7.5) * 0.0125, floor + 0.0516, -0.246);
  }
  l.group.add(...fans);
  const lit = l.lights(new BoxGeometry(0.013, 0.0016, 0.004), strips);
  return (load: number) => {
    lit.set(load);
    for (const f of fans) f.rotation.y = -load * 9;
  };
}

export function createServer(): ServerModel {
  const layers = SLICE.map(() => new Layer());
  const track = agents(layers[0]);
  const find = retrieval(layers[1]), serve = serving(layers[2]), run = hardware(layers[3]);
  const group = new Group();
  for (const l of layers) { l.build(); group.add(l.group); }

  return {
    group,
    update(explode, focus, load) {
      const dim = clamp(Math.min(focus + 1, 4 - focus), 0, 1);
      for (let i = 0; i < 4; i++) {
        layers[i].group.position.y = lift(i, explode);
        const lit = clamp(2 - 2 * Math.abs(focus - i), 0, 1);
        for (const m of layers[i].materials) m.opacity = 1 - 0.74 * dim * (1 - lit);
      }
      track.set(Math.max(load, clamp(1.4 - Math.abs(focus) * 1.4, 0, 1)));
      find(smoothstep(explode, 0.7, 1) * clamp(1.4 - Math.abs(focus - 1) * 1.4, 0, 1));
      serve(load);
      run(load);
    },
    layerY(layer, explode) {
      const l = clamp(layer, 0, 3), i = Math.min(Math.floor(l), 2);
      return lerp(TOPS[i] + lift(i, explode), TOPS[i + 1] + lift(i + 1, explode), l - i);
    },
  };
}
