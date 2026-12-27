import { DynamicDrawUsage, Group, InstancedMesh, MathUtils, Matrix4, Color, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Vector3, BoxGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { ServerModel } from './server';

interface TokenFlow {
  /** Added inside the server's group, so it shares its space. */
  group: Group;
  /** Called every rendered frame; allocates nothing. Returns true while it needs another frame (idle shimmer). */
  update(flow: number, explode: number, time: number): boolean;
}

/** When, x, layer (fractions sit between two), height above that layer, z. */
type Stop = [at: number, x: number, layer: number, h: number, z: number];

const ASKED = 9, FOUND = 6, TOTAL = 24; // the question, the context retrieval adds, and the answer
const TRAIL = 5, STEP = 0.0055, ROUND = 0.005;
const AMBER = '#ffb000';
const { clamp, lerp, smoothstep } = MathUtils;

// Three routes along the track inlaid in the lid (see `agents` in server.ts).
const ROUTES = [
  [[-0.4, 0], [-0.3, 0], [-0.2, -0.1], [-0.04, -0.1], [0.06, 0], [0.16, 0], [0.26, 0.1], [0.4, 0.1]],
  [[-0.4, 0], [-0.3, 0], [-0.1, 0], [0.06, 0], [0.16, 0], [0.4, 0]],
  [[-0.4, 0], [-0.3, 0], [-0.2, -0.1], [-0.1, -0.2], [0.2, -0.2], [0.3, -0.1], [0.4, -0.1]],
];
// The three document blades that rise (see `retrieval` in server.ts).
const BLADES = [[-0.134, -0.2205], [0.174, -0.0815], [0.005, 0.0575]];

function journey(i: number): Stop[] {
  const stops: Stop[] = [];
  const lane = [0.127, -0.012, -0.151][i % 3];
  // Each GPU answers with its own run of six, and the four runs make one line.
  const gpu = ((i % 4) - 1.5) * 0.219, k = Math.floor(i / 4), beside = gpu + (k % 2 ? 0.036 : -0.036);
  if (i < ASKED) {
    const x = (i - 4) * 0.047, route = ROUTES[i % 3], end = route.at(-1)![1];
    stops.push([0.015, x, 0.5, -0.022, 0.36], [0.06, x, 0.5, -0.022, 0.2], [0.125, -0.5, 0.5, 0, 0], [0.145, -0.5, 0, 0.012, 0]);
    for (const [rx, rz] of route) stops.push([0.208 + rx * 0.14, rx, 0, 0.012, rz]);
    stops.push([0.28, 0.5, 0, 0.012, end], [0.31, 0.5, 1, 0.02, lane], [0.33, 0.42, 1, 0.02, lane]);
  } else if (i < ASKED + FOUND) {
    const [x, z] = BLADES[i % 3];
    stops.push([0.38, x, 1, 0.045, z], [0.41, x, 1, 0.07, z]);
  }
  if (i < ASKED + FOUND) {
    const x = gpu * 0.9 + ((i * 0.618) % 1 - 0.5) * 0.16, z = 0.22 - ((i % 3) * 5 + Math.floor(i / 3)) * 0.033;
    stops.push([0.47, -0.42, 1, 0.02, lane], [0.49, -0.5, 1, 0.02, lane], [0.515, -0.5, 2, 0.03, z]);
    stops.push([0.57, x - 0.02, 2, 0.03, z], [0.63, x + 0.02, 2, 0.03, z], [0.68, x + 0.02, 2, 0.03, -0.36]);
  }
  if (i < ASKED + FOUND) stops.push([0.715, beside, 3, 0.014, -0.36], [0.74, beside, 3, 0.014, -0.2]);
  else stops.push([0.8, beside, 3, 0.014, 0.05]);
  const place = (i % 4 * 6 + k - 11.5) * 0.0372;
  stops.push([0.86, beside, 3, 0.014, 0.17], [0.89, place, 3, -0.03, 0.27], [0.925, place, 3, -0.03, 0.36], [0.96, place, 3, -0.053, 0.43]);
  return stops;
}

export function createTokens(server: ServerModel): TokenFlow {
  const group = new Group();
  const solid = new MeshStandardMaterial({ roughness: 0.35 });
  solid.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * 0.45;');
  };
  const tiles = new InstancedMesh(new RoundedBoxGeometry(0.029, 0.018, 0.029, 3, 0.006), solid, TOTAL);
  tiles.castShadow = true;
  // A dark bed under each tile keeps it readable on fog, on the white blades and on amber cells.
  const beds = new InstancedMesh(new RoundedBoxGeometry(0.036, 0.007, 0.036, 3, 0.003).translate(0, -0.0085, 0), new MeshStandardMaterial({ color: '#0c2b24', roughness: 0.6 }), TOTAL);
  beds.instanceMatrix = tiles.instanceMatrix;
  const trails = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false }), TOTAL * TRAIL);
  for (const mesh of [tiles, beds, trails]) {
    mesh.frustumCulled = false; // the instances move, the bounds would not
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    group.add(mesh);
  }

  const amber = new Color(AMBER), color = new Color();
  for (let i = 0; i < TOTAL; i++) tiles.setColorAt(i, amber);
  const paths = Array.from({ length: TOTAL }, (_, i) => journey(i));
  const lags = paths.map((_, i) => (4 - (i < ASKED ? i : (i - 4) % 9)) * 0.01);
  const heights = [0, 0, 0, 0];
  const here = new Vector3(), next = new Vector3(), mid = new Vector3(), size = new Vector3(), along = new Vector3(0, 0, 1);
  const turn = new Quaternion(), still = new Quaternion(), m = new Matrix4();
  let open = 0;

  function add(out: Vector3, path: Stop[], p: number, weight: number) {
    let n = 1;
    while (n < path.length - 1 && path[n][0] < p) n++;
    const a = path[n - 1], b = path[n], t = clamp((p - a[0]) / (b[0] - a[0]), 0, 1);
    const layer = lerp(a[2], b[2], t), l = Math.min(Math.floor(layer), 2);
    const x = lerp(a[1], b[1], t), y = lerp(heights[l], heights[l + 1], layer - l) + lerp(a[3], b[3], t);
    // Shut, the whole journey stays inside the case.
    out.x += weight * lerp(clamp(x, -0.43, 0.43), x, open);
    out.y += weight * lerp(Math.min(y, 0.04), y, Math.min(1, open * 4));
    out.z += weight * lerp(a[4], b[4], t);
  }
  /** Straight track with its corners rounded off. */
  function at(out: Vector3, path: Stop[], p: number) {
    out.set(0, 0, 0);
    add(out, path, p - ROUND, 0.25);
    add(out, path, p, 0.5);
    add(out, path, p + ROUND, 0.25);
  }

  return {
    group,
    update(flow, explode, time) {
      open = explode;
      for (let l = 0; l < 4; l++) heights[l] = server.layerY(l, explode);
      const spread = clamp(Math.min(flow * 5, (1 - flow) * 10), 0, 1);
      const glow = time ? 0.22 * smoothstep(Math.min(flow, 1 - flow), 0.05, 0.12) : 0;
      for (let i = 0; i < TOTAL; i++) {
        const path = paths[i], p = flow + lags[i] * spread;
        const born = i < ASKED ? 1 : smoothstep(p, path[0][0], path[0][0] + 0.02);
        at(here, path, p);
        tiles.setMatrixAt(i, m.compose(here, still, size.setScalar(born)));
        tiles.setColorAt(i, color.copy(amber).multiplyScalar(1 - glow * (0.5 + 0.5 * Math.sin(time * 2.4 - i * 0.7))));
        for (let k = 0; k < TRAIL; k++) {
          at(next, path, p - (k + 1) * STEP);
          mid.subVectors(here, next);
          const length = mid.length(), thick = length > 1e-5 ? born * 0.009 * (1 - k / TRAIL) : 0;
          if (thick) turn.setFromUnitVectors(along, mid.divideScalar(length));
          trails.setMatrixAt(i * TRAIL + k, m.compose(mid.addVectors(here, next).multiplyScalar(0.5), turn, size.set(thick, thick * 0.5, thick && length)));
          here.copy(next);
        }
      }
      tiles.instanceMatrix.needsUpdate = trails.instanceMatrix.needsUpdate = tiles.instanceColor!.needsUpdate = true;
      return flow > 0.05 && flow < 0.95;
    },
  };
}
