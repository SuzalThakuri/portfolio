import { ScrollTrigger } from './motion';

// The single source of truth for the 3D server. Sections tween `stage`; the renderer only reads it.
export interface Pose {
  /** Offset from viewport centre, as a fraction of viewport width / height. +y is down, as in CSS. */
  x: number; y: number;
  /** Rotation in radians. rx = 0 looks at the front panel, rx = PI/2 looks straight down at the lid. */
  rx: number; ry: number; rz: number;
  /** Server width as a fraction of `span()`: the viewport width, unless the window is short. */
  scale: number;
  /** 0 closed, 1 fully open. */
  explode: number;
  /** Highlighted layer 0..3. -1 (before the first) and 4 (after the last) mean none. Fractions blend between neighbours. */
  focus: number;
  /** Where the question's tokens are: 0 waiting outside the front, 0.2 agents, 0.4 retrieval, 0.6 serving, 0.8 hardware, 1 answered and out of the front. */
  flow: number;
  /** How full the KV cache and GPUs are, 0..1. */
  load: number;
}

const base: Pose = { x: 0, y: 0, rx: 0.4, ry: -0.5, rz: 0, scale: 0.5, explode: 0, focus: -1, flow: 0, load: 0.1 };

const desktop = {
  hero: { ...base, x: 0.01, y: -0.13, rx: 0.42, ry: -0.42, scale: 0.56 },
  ask: { ...base, y: 0.2, rx: 0.2, ry: 0, scale: 0.42 },
  insideStart: { ...base, x: 0.2, rx: 0.4, ry: -0.6, scale: 0.36, flow: 0.12 },
  insideOpen: { ...base, x: 0.21, rx: 0.42, ry: -0.7, scale: 0.33, explode: 1, flow: 0.12 },
  insideEnd: { ...base, x: 0.21, rx: 0.42, ry: -1, scale: 0.33, explode: 1, focus: 3, flow: 0.8, load: 1 },
  answer: { ...base, x: 0.22, y: 0, rx: 0.36, ry: -0.5, scale: 0.34, focus: 4, flow: 1, load: 0.4 },
  clusterStart: { ...base, x: -0.2, y: 0.9, rx: 0.5, ry: -0.6, scale: 0.28, flow: 0.12, load: 0 },
  cluster: { ...base, x: -0.2, y: 0.2, rx: 0.34, ry: 0.45, scale: 0.31, flow: 0.12, load: 0 },
  contactStart: { ...base, y: 0.9, rx: 0.6, ry: -0.9, scale: 0.3, flow: 1 },
  contact: { ...base, y: -0.18, rx: 0.28, ry: 0, scale: 0.4, flow: 1, load: 0.3 },
} satisfies Record<string, Pose>;

export type PoseName = keyof typeof desktop;

const mobile: Record<PoseName, Partial<Pose>> = {
  hero: { x: 0, y: -0.16, rx: 0.5, scale: 0.82 },
  ask: { y: 0.24, scale: 0.78 },
  insideStart: { x: 0, y: 0.18, scale: 0.6 },
  insideOpen: { x: 0, y: 0.18, scale: 0.55 },
  insideEnd: { x: 0, y: 0.18, scale: 0.55 },
  answer: { x: 0, y: 0.28, scale: 0.62 },
  clusterStart: { x: 0, scale: 0.6 },
  cluster: { x: 0, y: 0.19, scale: 0.6 },
  contactStart: { scale: 0.6 },
  contact: { y: -0.22, scale: 0.76 },
};

export function pose(name: PoseName, isMobile: boolean): Pose {
  const p: Pose = { ...desktop[name], ...(isMobile ? mobile[name] : {}) };
  // Small and landscape (a turned phone, a zoomed window): beside the text, because there is no room below it.
  if (isMobile && innerWidth > innerHeight && !name.startsWith('contact')) p.x = 0.28;
  if (name === 'ask' && !isMobile && innerWidth > innerHeight && innerHeight <= 500) Object.assign(p, { x: 0.28, y: 0.04, scale: 0.34 });
  // A short window, as when two are stacked: no room under the button.
  if (name.startsWith('cluster') && !isMobile && innerHeight <= 560) Object.assign(p, { x: 0.24 }, name === 'cluster' && { y: 0.08 });
  return p;
}

/** What `scale` multiplies. Short windows cap it, so the server never outgrows the height. */
export const span = (width: number, height: number) => Math.min(width, height * (width < 768 ? 0.75 : 1.6));

export const FOV = 24;
/** How far the server turns towards the mouse, in radians per screen. */
export const LEAN = { rx: 0.1, ry: 0.2 };

/** Where a point of the server lands on screen, and how many pixels one server width is at that depth. */
export function project(p: Pose, x: number, y: number, z: number, w = innerWidth, h = innerHeight) {
  const size = p.scale * span(w, h), far = 0.5 / Math.tan((FOV * Math.PI) / 360);
  const depth = z * Math.cos(p.ry) - x * Math.sin(p.ry);
  const near = far / (far - ((y * Math.sin(p.rx) + depth * Math.cos(p.rx)) * size) / h), unit = size * near;
  return {
    unit,
    x: w / 2 + p.x * w * near + (x * Math.cos(p.ry) + z * Math.sin(p.ry)) * unit,
    y: h / 2 + p.y * h * near - (y * Math.cos(p.rx) - depth * Math.sin(p.rx)) * unit,
  };
}

export const stage: Pose = { ...desktop.hero };

const order = ['hero', 'ask', 'inside', 'answer', 'cluster', 'contact'] as const;
const drivers = new Map<string, { scroll: ScrollTrigger; own: Pose }>();

/** Copies the pose of the last section scrolled into. Late scrubs from sections left behind cannot touch the stage. */
export function sync() {
  const present = order.flatMap((id) => drivers.get(id) ?? []);
  const owner = present.findLast((d) => d.scroll.progress > 0) ?? present[0];
  if (owner) Object.assign(stage, owner.own);
}
ScrollTrigger.addEventListener('refresh', sync);

/** Each section scrubs its `own` pose, with `sync` as onUpdate, and registers it here. Returns the cleanup. */
export function drive(id: (typeof order)[number], scroll: ScrollTrigger, own: Pose) {
  drivers.set(id, { scroll, own });
  sync();
  return () => void drivers.delete(id);
}

/** Reduced motion: the server scrolls with its section, like a picture in the page. */
export function still(root: HTMLElement, p: Pose, start = 'top center', end = 'bottom center') {
  const place = (self: ScrollTrigger) => {
    if (self.isActive) Object.assign(stage, p, { y: p.y + root.getBoundingClientRect().top / innerHeight });
  };
  ScrollTrigger.create({ trigger: root, start, end, onUpdate: place, onRefresh: place });
}
