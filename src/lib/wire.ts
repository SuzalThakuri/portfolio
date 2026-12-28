import { LANE, lane, spot, tokensIn, type Cluster, type Flight, type Machine, type Spot } from './cluster';

const INK = '#0c2b24', AMBER = '#ffb000', FOG = '#e4e8e4';
// All sizes are fractions of the server's width.
const GAUGE = 0.034, SLEEPER = 0.066, SPACING = 0.045, TILE = 0.042, LETTER = 0.12;
const APART = 0.05; // docked, the two bowed lanes become a straight double track, each this far from the middle
const WORDS = [0.062, 0.03, 0.05, 0.036, 0.062, 0.026, 0.046]; // an answer reads as a line of text

/** The double track from the oldest machine to another one. `laid` 0..1 has been built; `lock` 0 bowed, 1 docked. */
interface Track { a: Machine; b: Machine; laid: number; lock: number; speed: number }

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const smooth = (t: number) => t * t * (3 - 2 * t);

const onTrack = (f: Flight) => f.kind === 'question' || f.kind === 'answer';

/** Moves a point on a lane sideways, to its side of the docked double track. */
function shift<T extends { x: number; y: number; heading: number }>(p: T, by: number) {
  p.x += Math.sin(p.heading) * by;
  p.y -= Math.cos(p.heading) * by;
  return p;
}

/**
 * Draws this window's view of the shared screen: the tracks and everything that flies. Call `draw(now)` right after
 * `cluster.tick(now)`. `canvas` gets letters and rescues and may be anywhere and any size: it shows the part of the screen it covers.
 * The track and its trains go on a canvas of their own behind the 3D server, so they come out from under the metal and under any text.
 * Mount again after a new `join()`.
 */
export function mountWire(canvas: HTMLCanvasElement, cluster: Cluster) {
  const bed = document.createElement('canvas');
  bed.ariaHidden = 'true';
  bed.style.cssText = 'position:fixed;inset:0;width:100%;height:100vh;pointer-events:none';
  (document.querySelector('.stage') ?? document.body.firstChild)!.before(bed);
  const sky = canvas.getContext('2d')!, ground = bed.getContext('2d')!;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const tracks = new Map<string, Track>();
  let last = 0;

  function drawLane({ laid, lock }: Track, a: Machine, b: Machine) {
    const at = (s: number) => {
      const size = a.size + (b.size - a.size) * s;
      return { ...shift(lane(a.port, b.port, LANE * (1 - lock), s), lock * APART * size), size };
    };
    // Built from both ends at once, meeting in the middle; taken up towards the one that is left.
    const [here, there] = [a, b].map((m) => cluster.machines.includes(m)), built = smooth(laid), steps = 72;
    const out = here ? (there ? built / 2 : built) : 0, back = there ? (here ? built / 2 : built) : 0;
    const rails = new Path2D(), sleepers = new Path2D();
    let before = at(0), walked = 0, next = 0;
    for (let i = 1; i <= steps; i++) {
      const p = at(i / steps), step = Math.hypot(p.x - before.x, p.y - before.y);
      const shown = (i - 1) / steps < out || i / steps > 1 - back;
      if (shown) {
        for (const side of [-GAUGE / 2, GAUGE / 2]) {
          const from = shift({ ...before }, side * before.size), to = shift({ ...p }, side * p.size);
          rails.moveTo(from.x, from.y);
          rails.lineTo(to.x, to.y);
        }
      }
      for (; next < walked + step; next += SPACING * p.size) {
        if (!shown) continue;
        const t = (next - walked) / step, x = before.x + (p.x - before.x) * t, y = before.y + (p.y - before.y) * t;
        const dx = Math.sin(p.heading) * p.size * SLEEPER / 2, dy = Math.cos(p.heading) * p.size * SLEEPER / 2;
        sleepers.moveTo(x + dx, y - dy);
        sleepers.lineTo(x - dx, y + dy);
      }
      walked += step;
      before = p;
    }
    ground.lineCap = 'butt';
    ground.strokeStyle = '#0c2b2452';
    ground.lineWidth = a.size * 0.0095;
    ground.stroke(sleepers);
    ground.lineCap = 'round';
    ground.strokeStyle = INK;
    ground.lineWidth = Math.max(1.5, a.size * 0.0042);
    ground.stroke(rails);
  }

  /** The joint bars that clamp two docked windows together, long enough to show on both sides of the gap. */
  function drawJoint({ lock, laid }: Track, a: Machine, b: Machine) {
    const shut = smooth(clamp(lock * 3 - 2) * clamp(laid * 10 - 9)); // on with the last piece of track, off with the first
    if (!shut) return;
    const seam = (p: number, pl: number, q: number, ql: number) => (p < q ? [q - p - pl, (p + pl + q) / 2] : [p - q - ql, (q + ql + p) / 2]);
    const [gx, x] = seam(a.view.x, a.view.w, b.view.x, b.view.w), [gy, y] = seam(a.view.y, a.view.h, b.view.y, b.view.h);
    const s = gx > gy ? (x - a.port.x) / (b.port.x - a.port.x) : (y - a.port.y) / (b.port.y - a.port.y);
    if (!(s > 0.05 && s < 0.95)) return;
    const size = a.size + (b.size - a.size) * s, half = (Math.max(gx, gy, 0) / 2 + 0.06 * size) * shut, thick = 0.017 * size;
    const p = shift(lane(a.port, b.port, LANE * (1 - lock), s), lock * APART * size);
    ground.save();
    ground.translate(p.x, p.y);
    ground.rotate(p.heading);
    for (const side of [-1, 1]) {
      const rail = (side * GAUGE * size) / 2;
      ground.fillStyle = INK;
      ground.beginPath();
      ground.roundRect(-half, rail - thick / 2, 2 * half, thick, thick / 3);
      ground.fill();
      ground.fillStyle = FOG;
      ground.beginPath();
      for (const end of [-1, 1]) for (const bolt of [0.016, 0.042]) {
        const bx = end * (half - bolt * size);
        ground.moveTo(bx + thick / 5, rail);
        ground.arc(bx, rail, thick / 5, 0, 7);
      }
      ground.fill();
    }
    ground.restore();
  }

  /** A tile on its dark bed, like the ones in front of the server. */
  function tile(g: CanvasRenderingContext2D, p: Spot, long: number, wide: number, turn = p.heading) {
    const k = p.size * p.scale, w = long * k, h = wide * k, rim = Math.max(1.5, 0.0055 * p.size) * p.scale;
    g.save();
    g.translate(p.x, p.y);
    g.rotate(turn);
    g.fillStyle = INK;
    g.beginPath();
    g.roundRect(-w / 2 - rim, -h / 2 - rim, w + 2 * rim, h + 2 * rim, 0.22 * h + rim);
    g.fill();
    g.fillStyle = AMBER;
    g.beginPath();
    g.roundRect(-w / 2, -h / 2, w, h, 0.22 * h);
    g.fill();
  }

  function drawFlight(flight: Flight, now: number) {
    const g = onTrack(flight) ? ground : sky; // trains go under the metal with their rails
    const { known } = cluster, { kind, letter } = flight;
    const track = tracks.get(`${flight.from}/${flight.to}`) ?? tracks.get(`${flight.to}/${flight.from}`);
    const lock = (onTrack(flight) && track?.lock) || 0;
    const f = lock ? { ...flight, bend: flight.bend * (1 - lock) } : flight;
    const at = (t: number, i: number) => {
      const p = spot(f, known, t, i);
      if (p && letter) p.size = Math.max(p.size, 280); // readable beside a small server too
      return p && shift(p, lock * APART * p.size);
    };
    const n = tokensIn(f), hurry = kind === 'rescue';

    // The trail is where the token has just been.
    for (let i = hurry ? 0 : n - 1; i < n; i++) {
      const p = at(now, i), steps = hurry ? 10 : 7;
      if (!p?.scale) continue;
      const path = new Path2D(), other: Spot[] = [], half = (letter ? LETTER : TILE) * 0.36 * p.size * p.scale;
      let q = p;
      for (let k = 0; k <= steps; k++) {
        q = at(now - k * 14, i) ?? q;
        const thin = half * (1 - k / steps);
        other.push(shift({ ...q }, -thin));
        shift(q, thin);
        path.lineTo(q.x, q.y);
      }
      for (const o of other.reverse()) path.lineTo(o.x, o.y);
      const fade = g.createLinearGradient(p.x, p.y, q.x, q.y);
      fade.addColorStop(0, AMBER);
      fade.addColorStop(1, '#ffb00000');
      g.fillStyle = fade;
      g.fill(path);
    }

    for (let i = n - 1; i >= 0; i--) {
      const p = at(now, i);
      if (!p?.scale) continue;
      if (letter) { // also one on its way home
        tile(g, p, LETTER, LETTER, Math.sin(2 * p.heading) * 0.3); // leans with the flight, never upside down
        g.fillStyle = INK;
        g.scale(p.scale, p.scale);
        g.font = `700 ${0.082 * p.size}px 'Archivo Variable', sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'alphabetic';
        g.fillText(letter.trim(), 0, 0.029 * p.size, LETTER * 0.86 * p.size);
      } else if (kind === 'answer') tile(g, p, WORDS[i % WORDS.length], 0.022);
      else if (hurry) tile(g, p, TILE * 1.3, TILE * 0.8);
      else tile(g, p, TILE, TILE);
      g.restore();
    }
  }

  /** Clears a canvas and points it at the part of the screen it covers. */
  function aim(g: CanvasRenderingContext2D) {
    const { canvas } = g, { view } = cluster.self, r = canvas.getBoundingClientRect(), ratio = Math.min(devicePixelRatio, 2);
    const w = Math.round(r.width * ratio), h = Math.round(r.height * ratio), k = (ratio * innerWidth) / view.w;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, w, h);
    g.setTransform(k, 0, 0, k, -view.x * k - r.left * ratio, -view.y * k - r.top * ratio);
  }

  return {
    draw(now: number) {
      const { machines, links, flights } = cluster;
      const dt = clamp(now - last, 0, 50) / 1000;
      last = now;

      const [head, ...rest] = machines, wanted = new Set(rest.map((m) => `${head.id}/${m.id}`));
      for (const b of rest) {
        const id = `${head.id}/${b.id}`;
        if (!tracks.has(id)) tracks.set(id, { a: head, b, laid: 0, lock: 0, speed: 0 });
      }
      for (const f of flights) if (onTrack(f)) wanted.add(`${f.from}/${f.to}`).add(`${f.to}/${f.from}`); // not lifted under a train
      for (const [id, t] of tracks) {
        const docked = links.some(([a, b]) => (a === t.a && b === t.b) || (a === t.b && b === t.a)) ? 1 : 0;
        t.laid = calm.matches ? +wanted.has(id) : clamp(t.laid + (wanted.has(id) ? dt / 0.9 : -dt / 0.5));
        if (calm.matches) t.lock = docked;
        // A stiff spring: over in a quarter of a second, with one small knock past the end.
        else for (let i = 0; i < 4; i++) {
          t.speed += ((docked - t.lock) * 900 - t.speed * 36) * dt / 4;
          t.lock += t.speed * dt / 4;
        }
        if (!t.laid && !wanted.has(id)) tracks.delete(id);
      }

      bed.style.opacity = canvas.style.opacity;
      aim(ground);
      aim(sky);
      for (const t of tracks.values()) {
        drawLane(t, t.a, t.b);
        drawLane(t, t.b, t.a);
        drawJoint(t, t.a, t.b);
        drawJoint(t, t.b, t.a);
      }
      if (!calm.matches) for (const f of flights) drawFlight(f, now);
    },
    destroy() {
      bed.remove();
      sky.reset();
    },
  };
}
