import {
  BoxGeometry, CanvasTexture, Color, DirectionalLight, DoubleSide, Group, Mesh, MeshBasicMaterial, NeutralToneMapping,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, PointLight, Scene, ShaderChunk, WebGLRenderer,
} from 'three';
import { createServer } from './server';
import { createTokens } from './tokens';
import { FOV, LEAN, span, stage, type Pose } from './stage-state';

const keys = Object.keys(stage) as (keyof Pose)[];

/** A dark-walled studio with an overhead softbox, two side strips, a front fill and light bouncing off the table. */
function studio(renderer: WebGLRenderer) {
  const room = new Scene();
  const box = new BoxGeometry();
  const add = (level: number, size: [number, number, number], at: [number, number, number], turn = 0) => {
    const mesh = new Mesh(box, new MeshBasicMaterial({ color: new Color().setScalar(level), side: DoubleSide }));
    mesh.scale.set(...size);
    mesh.position.set(...at);
    mesh.rotation.y = turn;
    room.add(mesh);
  };
  add(0.16, [20, 14, 20], [0, 0, 0]);
  add(2.6, [6, 0.1, 4], [-5, 6.5, -1], 0.25);
  add(7, [14, 0.1, 1.6], [0, 6.5, 3]); // seen only by the front edges
  add(5, [0.1, 8, 1.4], [-9, 1, 4]);
  add(4.5, [0.1, 7, 1], [9, 1, -4]);
  add(1.6, [8, 4, 0.1], [-2, 3, 9.5]);
  add(1.1, [16, 0.1, 12], [0, -6.5, 4]);
  const pmrem = new PMREMGenerator(renderer);
  const { texture } = pmrem.fromScene(room, 0.03);
  pmrem.dispose();
  return texture;
}

function contactShadow() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.shadowColor = '#fff';
  g.shadowOffsetX = 256; // draw only the blur: the rectangle itself stays off canvas
  for (const [blur, alpha] of [[50, 0.7], [10, 0.6]]) { // a soft spread, and a tight dark line where metal meets table
    g.shadowBlur = blur;
    g.globalAlpha = alpha;
    g.fillRect(66 - 256, 77, 124, 102);
  }
  const mesh = new Mesh(new PlaneGeometry(2, 1.5), new MeshBasicMaterial({ color: '#0c2b24', map: new CanvasTexture(c), transparent: true, depthWrite: false, toneMapped: false }));
  // Noise hides the bands an 8-bit fade leaves on a flat page colour.
  mesh.material.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <alphamap_fragment>', 'diffuseColor.a += (rand(gl_FragCoord.xy) - 0.5) * min(diffuseColor.a, 0.008);');
  };
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -1; // the server draws in the transparent queue too
  return mesh;
}

export async function mountStage(host: HTMLElement) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
  // Khronos Neutral keeps the enamel green, and with less of its fade to white the lit amber stays amber.
  ShaderChunk.tonemapping_pars_fragment = ShaderChunk.tonemapping_pars_fragment.replace('Desaturation = 0.15', 'Desaturation = 0.03');
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;

  const scene = new Scene();
  scene.environment = studio(renderer);
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 10);
  camera.position.z = 0.5 / Math.tan((FOV * Math.PI) / 360); // the view is exactly 1 unit tall at z = 0

  const key = new DirectionalLight('#fff6e8', 2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.normalBias = 0.004;
  key.shadow.radius = 5;
  Object.assign(key.shadow.camera, { left: -0.9, right: 0.9, top: 0.9, bottom: -0.9, near: 1, far: 6 });

  const lamp = new PointLight('#fff1dc'); // close to the metal, so the light falls away across the lid

  const server = createServer();
  const tokens = createTokens(server);
  server.group.add(tokens.group);
  const shadow = contactShadow();
  shadow.position.set(0, -0.09, 0.02);
  const rig = new Group();
  rig.rotation.order = 'ZXY'; // spin on the turntable, tilt towards the viewer, then roll
  rig.add(server.group, shadow);
  scene.add(rig, key, key.target, lamp);

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const now: Pose = { ...stage };
  const target: Pose = { ...stage };
  const pointer = { x: 0, y: 0 };
  let snap = true, moved = true, shade = true, shimmer = false, last = 0, drawn = 0;

  function draw() {
    if (shade) renderer.shadowMap.needsUpdate = true;
    moved = shade = false;
    drawn = last;
    rig.scale.setScalar((now.scale * span(host.clientWidth, host.clientHeight)) / host.clientHeight);
    rig.position.set(now.x * camera.aspect, -now.y, 0);
    rig.rotation.set(now.rx, now.ry, now.rz);
    key.target.position.copy(rig.position);
    key.position.set(-1.4, 3.2, 2).add(rig.position);
    const size = rig.scale.x;
    lamp.position.set(-0.6 * size, 0.95 * size, 0.35 * size).add(rig.position);
    lamp.intensity = 2.2 * size * size;
    shadow.material.opacity = 0.5 * Math.max(0, 1 - now.explode * 2.5);
    server.update(now.explode, now.focus, now.load);
    // Idle shimmer holds still for people who asked for less motion.
    shimmer = tokens.update(now.flow, now.explode, calm.matches ? 0 : last / 1000) && !calm.matches;
    renderer.render(scene, camera);
  }

  function frame(t: number) {
    const ease = snap || calm.matches ? 1 : 1 - Math.exp(-Math.min(t - last, 100) / 110);
    last = t;
    snap = false;
    Object.assign(target, stage);
    if (!calm.matches) { target.rx += pointer.y * LEAN.rx; target.ry += pointer.x * LEAN.ry; }
    for (const k of keys) {
      const d = target[k] - now[k];
      if (!d) continue;
      now[k] = Math.abs(d) < 1e-4 ? target[k] : now[k] + d * ease;
      moved = true;
      if (k !== 'load' || now.explode) shade = true; // lamps cast no shadow; the fans show only when it is open
    }
    if (moved || (shimmer && t - drawn > 50)) draw(); // the shimmer alone is fine at 20 frames a second
  }

  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    pointer.x = e.clientX / innerWidth - 0.5;
    pointer.y = e.clientY / innerHeight - 0.5;
  }, { passive: true });

  const resize = () => {
    const { clientWidth: w, clientHeight: h } = host;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    shade = true;
    draw();
  };

  const canvas = renderer.domElement;
  canvas.addEventListener('webglcontextlost', () => host.removeAttribute('data-ready'));
  canvas.addEventListener('webglcontextrestored', () => {
    scene.environment = studio(renderer);
    moved = shade = true;
    host.dataset.ready = '';
  });

  await renderer.compileAsync(scene, camera);
  host.append(canvas);
  Object.assign(now, stage);
  new ResizeObserver(resize).observe(host); // fires once on observe, which draws the first frame
  host.dataset.ready = '';

  // The loop runs only while a stage section is on screen; the browser already stops it in a hidden tab.
  return (active: boolean) => {
    snap ||= active;
    renderer.setAnimationLoop(active ? frame : null);
  };
}
