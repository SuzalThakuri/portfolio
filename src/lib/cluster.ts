// Windows of this site as machines in one cluster: who is there, where they are, and what flies between them.
// All positions are in SCREEN pixels, shared by every window. `now` is epoch ms, from `now()` below.
export interface Point { x: number; y: number }
export interface Box extends Point { w: number; h: number }
export interface Machine {
  id: string; joined: number;
  /** This window's viewport on the screen. `view.w / innerWidth` is screen pixels per CSS pixel. */
  view: Box;
  /** The whole window, toolbars included. */
  frame: Box;
  /** Middle of the server's front panel on the screen, and the server's width in screen pixels. */
  port: Point; size: number;
  /** 0..1, how busy it is. */
  load: number;
}
interface Start extends Point { vx: number; vy: number; scale: number }
export interface Flight {
  /** Unique per flight. `job` stays the same as a question flies out, comes back as an answer or is rescued. */
  id: string; job: string; leg: number;
  from: string; to: string; born: number; travel: number; bend: number;
  kind: 'question' | 'answer' | 'letter' | 'rescue'; letter?: string;
  /** Rescued in mid-air: where each token was, and how fast it was going, when it turned round. */
  start?: Start[];
  /** A rescue that carries a finished answer or a letter: nothing left to compute. */
  done?: boolean;
}
/** One token of a flight. `scale` 0..1 grows out of one server and shrinks into the next; `size` is the server width to draw it by. */
export interface Spot extends Point { heading: number; scale: number; size: number; progress: number }
export interface Cluster {
  readonly self: Machine;
  /** Machines at work, oldest first: questions arrive at machines[0]. Empty until this window is in. */
  readonly machines: readonly Machine[];
  /** `machines` by id, and also those that just left while something still flies from or to them. For `spot()`. */
  readonly known: ReadonlyMap<string, Machine>;
  readonly flights: readonly Flight[];
  /** Pairs of windows docked edge to edge. */
  readonly links: readonly (readonly [Machine, Machine])[];
  /** Four machines are already running; this one gets in when one leaves. */
  readonly waiting: boolean;
  /** Call once a frame while on screen. */
  tick(now: number): void;
  send(letter: string): void;
  leave(): void;
}

const NAME = 'portfolio-cluster', MAX = 4;
const EVERY = 420, WORK = 2600, FULL = 7; // one machine alone sits near 90% load
export const LANE = 0.3, LETTER_LANE = 0.5;
const TRAIN = { question: 5, answer: 7, letter: 1, rescue: 5 };

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// The system clock, which every window shares, at the resolution of performance.now(). Date.now() rounds down, so the
// largest offset seen is the true one. (performance.timeOrigin alone drifts apart between windows when a laptop sleeps.)
let offset = -Infinity;
export function now() {
  const t = performance.now(), d = Date.now() - t;
  if (d > offset || d < offset - 2) offset = d;
  return t + offset;
}

// ---- Geometry: pure, so every window draws the same picture

export const tokensIn = (f: Flight) => f.start?.length ?? TRAIN[f.kind];
export const travelTime = (a: Point, b: Point) => clamp(700 + 0.6 * (Math.hypot(b.x - a.x, b.y - a.y) - 300), 700, 1600);

/** Eases 0..1 with the given speeds at the start and the end. */
const glide = (u: number, a: number, b: number) => (((a + b - 2) * u + 3 - 2 * a - b) * u + a) * u;

/** A point of the lane from a to b. It bows to the left of travel, so there and back are two separate tracks. */
export function lane(a: Point, b: Point, bend: number, s: number) {
  const dx = b.x - a.x, dy = b.y - a.y, cx = dx / 2 + dy * bend, cy = dy / 2 - dx * bend, q = 1 - s;
  return {
    x: a.x + 2 * q * s * cx + s * s * dx,
    y: a.y + 2 * q * s * cy + s * s * dy,
    heading: Math.atan2(q * cy + s * (dy - cy), q * cx + s * (dx - cx)),
  };
}

/** Where token `i` of a flight is at a moment. Token 0 leads. Undefined if one of its machines is unknown. */
export function spot(f: Flight, known: ReadonlyMap<string, Machine>, now: number, i = 0): Spot | undefined {
  const a = known.get(f.from), b = known.get(f.to), home = b?.port;
  if (!a || !b || !home) return;
  const size = (a.size + b.size) / 2, p = f.start?.[i];

  if (!p) {
    // A rigid train: tokens a fixed distance apart, out of one server and into the other.
    const gap = 0.07 * size, length = Math.max(1, Math.hypot(home.x - a.port.x, home.y - a.port.y));
    const run = length + gap * (tokensIn(f) - 1);
    const d = glide(f.travel ? clamp((now - f.born) / f.travel) : 1, 0.35, 0.35) * run - i * gap;
    const s = clamp(d / length);
    return { ...lane(a.port, home, f.bend, s), scale: clamp(Math.min(d, length - d) / Math.min(0.12 * size, length / 3)), size: mix(a.size, b.size, s), progress: s };
  }

  // Turned round in mid-air: each token keeps its speed, swings about and heads home. The last one is nearest, so it leads.
  const travel = f.travel * (1 - 0.05 * i), dx = home.x - p.x, dy = home.y - p.y;
  const reach = Math.min(travel / 1.8, (150 + 0.2 * Math.hypot(dx, dy)) / (Math.hypot(p.vx, p.vy) || 1));
  const u = clamp((now - f.born) / travel), s = glide(u, Math.min(3, travel / (3 * reach)), 0.4), q = 1 - s;
  const x1 = p.vx * reach, y1 = p.vy * reach, x2 = 0.45 * dx + dy * f.bend, y2 = 0.45 * dy - dx * f.bend;
  const along = (p1: number, p2: number, p3: number) => 3 * q * q * s * p1 + 3 * q * s * s * p2 + s ** 3 * p3;
  const slope = (p1: number, p2: number, p3: number) => q * q * p1 + 2 * q * s * (p2 - p1) + s * s * (p3 - p2);
  const x = along(x1, x2, dx), y = along(y1, y2, dy);
  return {
    x: p.x + x, y: p.y + y, heading: Math.atan2(slope(y1, y2, dy), slope(x1, x2, dx)),
    scale: Math.min(mix(p.scale, 1, clamp(u * 4)), clamp(Math.hypot(dx - x, dy - y) / (0.12 * size))),
    size: mix(a.size, b.size, s), progress: s,
  };
}

/** The flight that brings home what was on its way to, or being worked on by, a machine that is gone. `k` fans out several. */
export function rescue(f: Flight, home: string, known: ReadonlyMap<string, Machine>, now: number, k = 0): Flight {
  const next = (from: string, more: Partial<Flight> = {}): Flight => {
    const a = known.get(from)?.port, b = known.get(home)?.port, away = a && b && from !== home;
    return {
      id: `${f.job}/${f.leg + 1}`, job: f.job, leg: f.leg + 1, from, to: home, born: now, travel: away ? travelTime(a, b) : 0,
      bend: LANE, kind: 'rescue', letter: f.letter, done: f.done || f.kind === 'answer' || f.kind === 'letter' || undefined, ...more,
    };
  };
  if (now >= f.born + f.travel) return next(f.to, { born: now + k * 110, bend: [0.3, -0.3, 0.5, -0.5, 0.1][k % 5] });

  const start: Start[] = [];
  for (let i = 0; i < tokensIn(f); i++) {
    const p = spot(f, known, now, i), q = spot(f, known, now + 8, i);
    if (p && q && (p.scale || p.progress)) start.push({ x: p.x, y: p.y, vx: (q.x - p.x) / 8, vy: (q.y - p.y) / 8, scale: p.scale });
  }
  const to = known.get(home)?.port, mid = start[start.length >> 1];
  if (!to || !mid) return next(f.from); // nothing had left yet
  const side = mid.vx * (to.y - mid.y) - mid.vy * (to.x - mid.x);
  return next(f.to, { start, travel: Math.max(1000, 1.2 * travelTime(mid, to)), bend: side < 0 ? -0.35 : 0.35 });
}

/** Do two windows stand edge to edge, or nearly? One lying over the other does not count. */
export const touching = ({ frame: a }: Machine, { frame: b }: Machine) =>
  Math.abs(Math.max(a.x - b.x - b.w, b.x - a.x - a.w, a.y - b.y - b.h, b.y - a.y - a.h)) < 24;

/** Of two versions of one job, does `a` replace `b`? The same answer in every window, whatever order they arrive in. */
export function replaces(a: Flight, b?: Flight) {
  if (!b || a.leg !== b.leg) return !b || a.leg > b.leg;
  if (a.kind !== b.kind) return a.kind === 'rescue';
  return a.to < b.to;
}

// ---- Messages: nothing from outside is trusted

const num = (v: unknown, lo = -1e5, hi = 1e5) => {
  if (typeof v !== 'number' || !(v >= lo && v <= hi)) throw 0;
  return v;
};
const name = (v: unknown) => {
  if (typeof v !== 'string' || !/^[\w-]{1,48}$/.test(v)) throw 0;
  return v;
};
const key = (v: unknown) => {
  if (typeof v !== 'string' || !v || v.length > 16 || /\p{Cc}/u.test(v)) throw 0;
  return v;
};
const box = (v: any): Box => ({ x: num(v.x), y: num(v.y), w: num(v.w, 0), h: num(v.h, 0) });
const checkMachine = (v: any): Machine => ({
  id: name(v.id), joined: num(v.joined, 0, 1e14), view: box(v.view), frame: box(v.frame),
  port: { x: num(v.port.x), y: num(v.port.y) }, size: num(v.size, 1), load: num(v.load, 0, 1),
});
const checkFlight = (v: any): Flight => {
  const job = name(v.job), leg = num(v.leg, 0, 1000), t = now();
  if (!Object.hasOwn(TRAIN, v.kind) || (v.start && !(v.start.length > 0 && v.start.length <= 8))) throw 0;
  return {
    id: `${job}/${leg}`, job, leg, from: name(v.from), to: name(v.to), born: num(v.born, t - 60_000, t + 10_000), travel: num(v.travel, 0, 5000),
    bend: num(v.bend, -1, 1), kind: v.kind, letter: v.letter === undefined && v.kind !== 'letter' ? undefined : key(v.letter), done: v.done === true || undefined,
    start: v.start && Array.from(v.start, (s: any) => ({ x: num(s.x), y: num(s.y), vx: num(s.vx, -100, 100), vy: num(s.vy, -100, 100), scale: num(s.scale, 0, 1) })),
  };
};
const list = <T>(v: unknown, max: number, check: (v: any) => T) =>
  (Array.isArray(v) ? v.slice(0, max) : []).flatMap((x) => { try { return [check(x)]; } catch { return []; } });

export interface Message { hello?: boolean; machine?: Machine; jobs?: Flight[]; ghosts?: Machine[] }
/** Rebuilds a message from the parts that make sense. */
export const parse = (v: any): Message => ({
  hello: v?.hello === true, machine: list([v?.machine], 1, checkMachine)[0],
  jobs: Array.isArray(v?.jobs) ? list(v.jobs, 300, checkFlight) : undefined, ghosts: list(v?.ghosts, 8, checkMachine),
});

// ---- Where this window's viewport is on the screen

const ZOOMS = [0.25, 1 / 3, 0.5, 2 / 3, 0.75, 0.8, 0.85, 0.9, 1, 1.1, 1.15, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
/** The browser zoom nearest to a measured ratio, if one is near. */
export function zoomNear(ratio: number) {
  const z = ZOOMS.reduce((a, b) => (Math.abs(b / ratio - 1) < Math.abs(a / ratio - 1) ? b : a));
  return Math.abs(z / ratio - 1) < 0.04 ? z : undefined;
}

/** Guesses the size of the toolbars; every pointer event gives the truth and corrects the guess. */
function locator() {
  let zoom = { dpr: 0, z: 1 }; // as measured by the pointer
  let fix = { x: 0, y: 0, bar: NaN };
  let first: { cx: number; cy: number; sx: number; sy: number; at: string } | undefined;
  let place = '', settled = 0;

  function guess() {
    const z = zoom.dpr === devicePixelRatio ? zoom.z : zoomNear(outerWidth / innerWidth) ?? 1;
    const side = (outerWidth - innerWidth * z) / 2, rim = side > 0 && side < 20 ? side : 0;
    const bar = Math.max(0, outerHeight - innerHeight * z - rim);
    return { z, bar, x: screenX + rim, y: screenY + bar };
  }
  const still = () => {
    const at = [screenX, screenY, outerWidth, outerHeight, innerWidth, innerHeight, devicePixelRatio].join();
    if (at !== place) { place = at; settled = performance.now() + 150; }
    return performance.now() > settled;
  };
  function onPointer(e: PointerEvent) {
    if (!still() || !e.isTrusted || (visualViewport?.scale ?? 1) !== 1) return;
    if (first?.at !== place) first = { cx: e.clientX, cy: e.clientY, sx: e.screenX, sy: e.screenY, at: place };
    const dx = e.clientX - first.cx, dy = e.clientY - first.cy;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > 100) {
      const z = zoomNear(Math.abs(dx) > Math.abs(dy) ? (e.screenX - first.sx) / dx : (e.screenY - first.sy) / dy);
      if (z) zoom = { dpr: devicePixelRatio, z };
    }
    const g = guess(), x = e.screenX - e.clientX * g.z - g.x, y = e.screenY - e.clientY * g.z - g.y;
    // Pointer positions are rounded: a smaller difference is noise.
    if (Math.abs(g.bar - fix.bar) > 3 || Math.hypot(x - fix.x, y - fix.y) > 0.9) fix = { x, y, bar: g.bar };
  }
  addEventListener('pointermove', onPointer, { passive: true });
  addEventListener('pointerdown', onPointer, { passive: true });
  return {
    origin() {
      still();
      const { z, bar, x, y } = guess(), { mozInnerScreenX: mx, mozInnerScreenY: my } = window as any;
      if (mx !== undefined) return { x: mx, y: my, z }; // Firefox simply tells
      return Math.abs(bar - fix.bar) > 3 ? { x, y, z } : { x: x + fix.x, y: y + fix.y, z };
    },
    stop() { removeEventListener('pointermove', onPointer); removeEventListener('pointerdown', onPointer); },
  };
}

// ---- The cluster

export let cluster: Cluster | undefined;

/** Can windows of this browser find each other? With all storage blocked, locks exist but every request is refused. */
export function able() {
  try { return localStorage.length >= 0 && 'BroadcastChannel' in globalThis && !!navigator.locks; } catch { return false; }
}

const letters = new Set<(letter: string) => void>();
/** Letters typed in the other windows, as they land here. */
export const onLetter = (cb: (letter: string) => void) => void letters.add(cb);

/** Joins, and stays in while the tab is visible: hiding it leaves, showing it again joins as a new machine. `port` is in CSS pixels of the viewport. */
export function join(port: () => { x: number; y: number; size: number }): Cluster | undefined {
  if (cluster) return cluster;
  if (!able()) return;

  const place = locator();
  const known = new Map<string, Machine>(), jobs = new Map<string, Flight>();
  const fate = new Map<string, 'alive' | 'gone'>(), awaited = new Set<string>(), delivered = new Set<string>();
  const lastLetter = new Map<string, { born: number; lands: number }>();
  const nowhere = () => ({ x: 0, y: 0, w: 0, h: 0 });
  const self: Machine = { id: '', joined: 0, view: nowhere(), frame: nowhere(), port: { x: 0, y: 0 }, size: 1, load: 0 };
  const state = { machines: [] as Machine[], flights: [] as Flight[], links: [] as [Machine, Machine][], waiting: false };
  let session: AbortController | undefined, channel: BroadcastChannel | undefined;
  let inside = false, ready = false, sent = '', last = 0, nextQuestion = 0, count = 0;

  const say = (m: Message) => channel?.postMessage(m);
  const put = (f: Omit<Flight, 'id'>) => {
    const full = { ...f, id: `${f.job}/${f.leg}` };
    jobs.set(f.job, full);
    say({ jobs: [full] });
  };
  const over = (f: Flight) => f.done || f.kind === 'answer' || f.kind === 'letter';
  const roll = () => {
    state.machines = [...known.values()].filter((m) => m === self || fate.get(m.id) === 'alive').sort((a, b) => a.joined - b.joined || (a.id < b.id ? -1 : 1));
  };

  function measure() {
    const { x, y, z } = place.origin(), p = port(), r = (v: number) => Math.round(v * 10) / 10;
    self.view = { x: r(x), y: r(y), w: r(innerWidth * z), h: r(innerHeight * z) };
    self.frame = { x: screenX, y: screenY, w: outerWidth, h: outerHeight };
    self.port = { x: r(x + p.x * z), y: r(y + p.y * z) };
    self.size = Math.max(1, r(p.size * z));
    return JSON.stringify([self.view, self.frame, self.port, self.size]);
  }

  /** Every machine holds a lock named after itself. Getting it means that window has closed, crashed or left. */
  function watch(id: string) {
    if (fate.has(id)) return;
    fate.set(id, 'alive');
    navigator.locks.request(`${NAME}/${id}`, { mode: 'shared', signal: session!.signal }, () => {
      fate.set(id, 'gone');
      awaited.delete(id);
      ready ||= !awaited.size;
      roll();
    }).catch(() => {});
  }

  function receive({ data }: MessageEvent) {
    if (!inside) return;
    const msg = parse(data), m = msg.machine;
    if (m && m.id !== self.id && fate.get(m.id) !== 'gone') {
      watch(m.id);
      const old = known.get(m.id), { view, frame, port, size } = m;
      if (old) Object.assign(old, { view, frame, port, size });
      else { known.set(m.id, m); roll(); }
    }
    for (const g of msg.ghosts ?? []) if (!known.has(g.id) && !fate.has(g.id)) { fate.set(g.id, 'gone'); known.set(g.id, g); }
    for (const f of msg.jobs ?? []) if (jobs.size < 500 && replaces(f, jobs.get(f.job))) jobs.set(f.job, f);
    if (m && msg.jobs) awaited.delete(m.id);
    ready ||= !awaited.size;
    if (msg.hello) say({ machine: self, jobs: [...jobs.values()], ghosts: [...known.values()].filter((g) => fate.get(g.id) === 'gone') });
  }

  async function enter() {
    if (session || document.hidden) return;
    const { signal } = (session = new AbortController());
    const left = new Promise<void>((r) => signal.addEventListener('abort', () => r()));
    self.id = crypto.randomUUID();
    channel = new BroadcastChannel(NAME);
    channel.onmessage = receive;

    // Four numbered places. Queue for all of them, keep the first that comes free.
    const queue = new AbortController();
    signal.addEventListener('abort', () => queue.abort());
    const full = setTimeout(() => (state.waiting = true), 300);
    await new Promise<void>((got) => {
      left.then(got);
      for (let i = 0; i < MAX; i++) {
        navigator.locks.request(`${NAME}:${i}`, { signal: queue.signal }, () => {
          if (queue.signal.aborted) return;
          queue.abort();
          got();
          return left;
        }).catch(() => {});
      }
    });
    clearTimeout(full);
    state.waiting = false;
    if (signal.aborted) return;

    self.joined = now();
    await new Promise<void>((got) => { left.then(got); navigator.locks.request(`${NAME}/${self.id}`, { signal }, () => (got(), left)).catch(() => {}); });
    if (signal.aborted) return;
    inside = true;
    awaited.add('roll call');
    sent = measure();
    known.set(self.id, self);
    roll();
    const { held = [] } = await navigator.locks.query();
    if (signal.aborted) return;
    // Start working only once every machine already there has told what it knows.
    const others = held.flatMap((l) => (l.name?.startsWith(`${NAME}/`) ? l.name.slice(NAME.length + 1) : [])).filter((id) => id !== self.id && fate.get(id) !== 'gone');
    for (const id of others) { awaited.add(id); watch(id); }
    awaited.delete('roll call');
    ready = !awaited.size;
    setTimeout(() => { if (!signal.aborted) ready = true; }, 1500); // a page frozen in a debugger never answers
    say({ hello: true, machine: self, jobs: [...jobs.values()] });
  }

  function exit() {
    session?.abort();
    channel?.close();
    session = channel = undefined;
    inside = ready = state.waiting = false;
    for (const c of [known, jobs, fate, awaited, delivered, lastLetter]) c.clear();
    Object.assign(state, { machines: [], flights: [], links: [] });
    self.load = 0;
  }

  function tick(t: number) {
    const dt = clamp(t - last, 0, 100);
    // The system clock was set back: everything under way lies in the future. Every window sees it, and all start afresh.
    if (t < last - 1000) { jobs.clear(); delivered.clear(); lastLetter.clear(); nextQuestion = 0; }
    last = t;
    const shape = measure();
    if (!inside) return;
    if (shape !== sent) { sent = shape; say({ machine: self }); }

    const { machines } = state, head = machines[0];
    const alive = (id: string) => id === self.id || fate.get(id) === 'alive';
    if (head === self && ready) {
      let k = 0;
      for (const f of jobs.values()) {
        const landed = t >= f.born + f.travel;
        if (alive(f.to) || (landed && over(f))) continue;
        put(rescue(f, f.kind === 'letter' && alive(f.from) ? f.from : self.id, known, t, landed ? k++ : 0));
      }
      if (t > nextQuestion) {
        nextQuestion = t + EVERY * (0.75 + 0.5 * Math.random());
        const busy = (m: Machine) => [...jobs.values()].filter((f) => f.to === m.id && !over(f)).length;
        // A new machine gets its first question once enough of its track is laid. (Not in the future: the clock may have been set back.)
        const to = machines.filter((m) => m === self || Math.abs(t - m.joined) > 600).reverse().reduce((a, b) => (busy(b) < busy(a) ? b : a)); // on a tie, the newest
        put({ job: `${self.id}-${count++}`, leg: 0, from: self.id, to: to.id, born: t, travel: to === self ? 0 : travelTime(self.port, to.port), bend: LANE, kind: 'question' });
      }
    }

    const work = new Map<string, number>(), used = new Set<string>();
    state.flights = [];
    for (const f of jobs.values()) {
      const lands = f.born + f.travel;
      if (t < lands) state.flights.push(f);
      else if (over(f)) {
        if (f.kind === 'letter' && f.to === self.id && !delivered.has(f.job)) {
          delivered.add(f.job);
          for (const cb of letters) cb(f.letter!);
        }
      } else if (f.to === self.id && t >= lands + WORK * (0.8 + (0.4 * (f.born % 997)) / 997)) {
        put({ job: f.job, leg: f.leg + 1, from: self.id, to: head.id, born: t, travel: head === self ? 0 : travelTime(self.port, head.port), bend: LANE, kind: 'answer' });
      } else work.set(f.to, (work.get(f.to) ?? 0) + 1);
      // Finished jobs are remembered a little longer, so a late message cannot bring them back.
      // Unfinished ones wait much longer: the oldest window may be stalled, and only it can rescue them.
      if (t > lands + (over(f) ? 3000 : 60_000)) { jobs.delete(f.job); delivered.delete(f.job); }
      else used.add(f.from).add(f.to);
    }
    for (const m of machines) m.load = mix(m.load, Math.min(1, (work.get(m.id) ?? 0) / FULL), 1 - Math.exp(-dt / 350));
    for (const id of known.keys()) if (!alive(id) && !used.has(id)) known.delete(id);
    state.links = machines.flatMap((a, i) => machines.slice(i + 1).filter((b) => touching(a, b)).map((b): [Machine, Machine] => [a, b]));
  }

  function send(letter: string) {
    try { key(letter); } catch { return; }
    const t = now();
    for (const m of state.machines) {
      if (m === self) continue;
      const before = lastLetter.get(m.id), born = Math.max(t, (before?.born ?? 0) + 60);
      if (born > t + 3000) continue; // someone is leaning on the keyboard
      const travel = Math.max(travelTime(self.port, m.port), (before?.lands ?? 0) + 40 - born); // never overtake
      lastLetter.set(m.id, { born, lands: born + travel });
      put({ job: `${self.id}-${count++}`, leg: 0, from: self.id, to: m.id, born, travel, bend: LETTER_LANE, kind: 'letter', letter });
    }
  }

  const onVisible = () => (document.hidden ? exit() : void enter());
  document.addEventListener('visibilitychange', onVisible);
  addEventListener('pagehide', exit);
  addEventListener('pageshow', enter);

  cluster = {
    self, known, tick, send,
    get machines() { return state.machines; },
    get flights() { return state.flights; },
    get links() { return state.links; },
    get waiting() { return state.waiting; },
    leave() {
      exit();
      place.stop();
      document.removeEventListener('visibilitychange', onVisible);
      removeEventListener('pagehide', exit);
      removeEventListener('pageshow', enter);
      cluster = undefined;
    },
  };
  measure();
  void enter();
  return cluster;
}
