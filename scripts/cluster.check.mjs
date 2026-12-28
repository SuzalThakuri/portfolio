// Checks lib/cluster.ts in real separate windows: positions, membership, work, letters, crashes, reloads.
// node scripts/cluster.check.mjs [outPrefix]   Needs the dev server. With outPrefix it also saves pictures.
import { desktop } from './windows.mjs';

const out = process.argv[2];
const PORT = { x: 0.5, y: 0.6, size: 0.45 }; // of the viewport's width, height, width
const html = `<!doctype html><title>check</title><style>body{margin:0;background:#e4e8e4;overflow:hidden}canvas{display:block}</style><canvas></canvas><script type="module">
import * as lib from '/src/lib/cluster.ts';
const c = document.querySelector('canvas'), g = c.getContext('2d');
const cluster = lib.join(() => ({ x: innerWidth * ${PORT.x}, y: innerHeight * ${PORT.y}, size: innerWidth * ${PORT.size} }));
Object.assign(window, { lib, cluster, got: '', maxStep: 0, track: '', last: undefined, log: new Map() });
addEventListener('pointermove', (e) => (last = e));
new BroadcastChannel('portfolio-cluster').onmessage = ({ data }) => { for (const f of data.jobs ?? []) { const l = log.get(f.job) ?? []; if (!l.some((x) => x.id === f.id && x.to === f.to && x.kind === f.kind)) log.set(f.job, [...l, f]); } };
lib.onLetter((l) => (got += l));
let at;
requestAnimationFrame(function frame() {
  requestAnimationFrame(frame);
  const t = window.frozen || lib.now();
  if (!window.frozen) cluster.tick(t);
  const { view } = cluster.self, z = view.w / innerWidth;
  if (window.track) { const p = cluster.known.get(track)?.port.x; if (at !== undefined && p !== undefined) maxStep = Math.max(maxStep, Math.abs(p - at)); at = p; }
  c.width = innerWidth; c.height = innerHeight;
  g.setTransform(1 / z, 0, 0, 1 / z, -view.x / z, -view.y / z);
  for (const m of cluster.machines) {
    g.fillStyle = '#1b5e4b'; g.fillRect(m.port.x - m.size / 2, m.port.y - m.size / 8, m.size, m.size / 4);
    g.fillStyle = '#ffb000'; g.fillRect(m.port.x - m.size / 2, m.port.y + m.size / 8 + 6, m.size * m.load, 5);
  }
  for (const f of cluster.flights) for (let i = lib.tokensIn(f) - 1; i >= 0; i--) {
    const p = lib.spot(f, cluster.known, t, i);
    if (!p?.scale) continue;
    g.save(); g.translate(p.x, p.y); g.rotate(p.heading); g.fillStyle = f.kind === 'rescue' ? '#0c2b24' : '#ffb000';
    const s = p.size * 0.05 * p.scale; g.fillRect(-s / 2, -s / 2, s, s); g.restore();
  }
});
</script>`;

let failed = 0;
const check = (name, ok, info = '') => { failed += !ok; console.log(ok ? 'ok    ' : 'FAILED', name, info); };
const until = async (page, fn, arg, timeout = 4000) => page.waitForFunction(fn, arg, { timeout, polling: 30 }).then(() => true, () => false);
const count = (page, n) => until(page, (n) => window.cluster?.machines.length === n, n);

const d = await desktop();
await d.context.route('**/cluster-check', (r) => r.fulfill({ contentType: 'text/html', body: html }));
/** Like d.open, but with noopener: each window gets its own process, as windows opened by hand do, so one can crash alone. */
async function open(left, top, width = 560, height = 460) {
  const bounds = { left, top, width, height };
  if (!d.windows.length) return d.open('/cluster-check', bounds);
  const [page] = await Promise.all([d.context.waitForEvent('page'), d.windows[0].evaluate(() => void window.open('/cluster-check', '', 'popup,noopener,width=560,height=460'))]);
  await page.waitForLoadState();
  await d.place(page, bounds);
  return page;
}
/** Photographs one moment: every window draws the same instant. */
async function snap(name) {
  if (!out) return;
  const freeze = (t) => Promise.all(d.windows.map((p) => p.evaluate((t) => void (frozen = t), t)));
  await freeze(await d.windows[0].evaluate(() => lib.now()));
  await d.shot(`${out}-${name}.png`);
  await freeze(0);
}
try {
  const a = await open(30, 60);
  check('alone, it is the first machine', await count(a, 1));
  await a.waitForTimeout(3500);
  const alone = await a.evaluate(() => cluster.machines[0].load);
  await snap('alone');

  const b = await open(960, 260);
  check('two windows find each other', (await Promise.all([count(a, 2), count(b, 2)])).every(Boolean));
  const spots = (page, t) => page.evaluate((t) => cluster.flights.filter((f) => f.born < t - 250).map((f) => [f.id, lib.spot(f, cluster.known, t, 0)]), t);
  // Compares the same flights at the same moment in both windows.
  const agree = async (p, q) => {
    let worst = 0, n = 0;
    for (let i = 0; i < 25 && n < 8; i++) {
      await p.waitForTimeout(180);
      const t = await p.evaluate(() => lib.now());
      const [m, o] = await Promise.all([spots(p, t), spots(q, t)]);
      for (const [id, s] of m) { const r = o.find(([k]) => k === id)?.[1]; if (r) { n++; worst = Math.max(worst, Math.hypot(r.x - s.x, r.y - s.y)); } }
    }
    return [n > 7 && worst < 1, `${worst.toFixed(3)}px over ${n}`];
  };
  await a.waitForTimeout(1500);
  check('they agree where a flight is', ...(await agree(a, b)));
  await snap('two');
  const clocks = [await a.evaluate(() => [lib.now() - Date.now()]), await b.evaluate(() => [lib.now() - Date.now()])];
  check('clocks are shared', clocks.every(([x]) => x >= -0.2 && x < 1.3), clocks.join(' '));

  // The pointer gives the exact origin, and it stays right after a move and a resize.
  const exact = async (p) => {
    await p.mouse.move(200, 200);
    await p.mouse.move(210, 220);
    await p.waitForTimeout(80);
    return p.evaluate(() => Math.hypot(last.screenX - last.clientX - cluster.self.view.x, last.screenY - last.clientY - cluster.self.view.y));
  };
  check('the viewport is where the pointer says', (await exact(a)) < 1 && (await exact(b)) < 1);
  check('two machines share the load', (await a.evaluate(() => cluster.machines[0].load)) < alone - 0.15, `${alone.toFixed(2)} then ${(await a.evaluate(() => cluster.machines[0].load)).toFixed(2)}`);

  // Moves look fluid from the other window, and settle on the same picture.
  await a.evaluate(() => (track = cluster.machines[1].id));
  await b.evaluate(() => (track = cluster.self.id));
  await b.waitForTimeout(100);
  await d.place(b, { left: 760, top: 200 });
  await b.waitForTimeout(300);
  const steps = [await a.evaluate(() => maxStep), await b.evaluate(() => maxStep)];
  check('the other window follows a jump at once', steps.every((s) => s > 199), steps.map((x) => x.toFixed(0)).join(' and '));
  await d.place(b, { width: 640, height: 520 });
  await b.waitForTimeout(400);
  check('after a move and a resize they agree', ...(await agree(b, a)));
  check('and the origin is exact', (await exact(b)) < 1);

  check('apart, they are not linked', (await a.evaluate(() => cluster.links.length)) === 0);
  await d.place(b, { left: 600, top: 100 });
  check('side by side, they are linked', (await until(a, () => cluster.links.length === 1)) && (await until(b, () => cluster.links.length === 1)));
  await snap('linked');
  await d.place(b, { left: 960, top: 260 });

  await a.evaluate(() => { for (const l of 'hello') cluster.send(l); });
  await b.evaluate(() => cluster.send('é'));
  await a.waitForTimeout(500);
  await snap('letters');
  await a.waitForTimeout(1800);
  const got = [await a.evaluate(() => got), await b.evaluate(() => got)];
  check('letters arrive once and in order', got[0] === 'é' && got[1] === 'hello', got.join(' '));

  // Six windows: four work, two wait.
  const c = await open(40, 560, 480, 320), e = await open(560, 560, 480, 320), f = await open(1100, 600, 460, 300), g = await open(700, 20, 400, 300);
  const four = async (...pages) => (await Promise.all(pages.map((p) => count(p, 4)))).every(Boolean);
  check('four machines work together', await four(a, b, c, e));
  check('the fifth and sixth wait', (await until(f, () => cluster.waiting && !cluster.machines.length)) && (await until(g, () => cluster.waiting)));
  await a.waitForTimeout(1500);
  check('four agree', ...(await agree(a, e)));
  await snap('six');

  // Closing one mid-work: its work turns round and comes home, and the next in line gets in.
  const gone = await b.evaluate(() => cluster.self.id);
  await b.close();
  check('work of a closed window comes home', await until(a, (id) => cluster.flights.some((x) => x.kind === 'rescue' && x.from === id && x.to === cluster.self.id), gone));
  await snap('rescue');
  const [fIn, gIn] = await Promise.all([until(f, () => cluster.machines.length === 4, null, 1500), until(g, () => cluster.machines.length === 4, null, 1500)]);
  check('exactly one of the waiting gets in', fIn !== gIn);
  const [next, idle] = fIn ? [f, g] : [g, f];

  // A crashed renderer, and it is the oldest machine: the next one takes over.
  const oldest = await a.evaluate(() => cluster.self.id);
  const heir = await c.evaluate(() => cluster.machines[1].id === cluster.self.id);
  d.windows.shift();
  a.goto('chrome://crash').catch(() => {});
  check('a crash is noticed and the next oldest takes over', heir && (await until(c, () => cluster.machines[0].id === cluster.self.id)));
  check('and gets the unfinished work', await until(c, (id) => cluster.flights.some((x) => x.kind === 'rescue' && x.from === id), oldest));
  check('the last one waiting gets in', await four(c, e, next, idle));

  // Reload storm.
  for (let i = 0; i < 5; i++) await Promise.all([e, next, idle].map((p, n) => p.waitForTimeout(n * 40).then(() => p.reload({ waitUntil: 'commit' }))));
  const ids = async () => (await Promise.all([c, e, next, idle].map((p) => p.evaluate(() => cluster.machines.map((m) => m.id).join()))));
  check('after fifteen reloads everyone sees the same four', (await four(c, e, next, idle)) && new Set(await ids()).size === 1);

  // Away and back, through the back-forward cache if the browser keeps the page.
  await e.goto('about:blank');
  check('navigating away leaves', await count(c, 3));
  await e.goBack({ waitUntil: 'commit' });
  check('going back joins again', await four(c, e, next, idle));

  const hide = (hidden) => e.evaluate((hidden) => { Object.defineProperty(document, 'hidden', { value: hidden, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, hidden);
  await hide(true);
  check('a hidden tab leaves', (await count(c, 3)) && (await e.evaluate(() => !cluster.machines.length)));
  await hide(false);
  check('and joins again when shown', await four(c, e, next, idle));

  await c.waitForTimeout(1500);
  const { lost, twice, total } = await c.evaluate(() => {
    const all = [...log.values()].map((legs) => legs.sort((x, y) => x.leg - y.leg || (lib.replaces(x, y) ? 1 : -1)));
    const over = (x) => x.done || x.kind === 'answer', t = lib.now();
    const due = all.filter((l) => l[0].kind !== 'letter' && t - l.at(-1).born > 6000);
    return { total: all.length, lost: due.filter((l) => !over(l.at(-1))).length, twice: all.filter((l) => l.some((x, i) => over(x) && l[i + 1] && l[i + 1].born > x.born + x.travel + 20)).length };
  });
  check('no question was lost or answered twice', total > 20 && !lost && !twice, `${total} questions, ${lost} lost, ${twice} twice`);

  // The system clock is set back a minute, for every window at once.
  await Promise.all([c, e, next, idle].map((p) => p.evaluate(() => { const real = Date.now; Date.now = () => real() - 60_000; })));
  await c.waitForTimeout(2500);
  check('work goes on after the clock is set back', await c.evaluate(() => cluster.flights.length < 12 && cluster.machines.some((m) => m.load > 0.05)));
  const moved = await e.evaluate(() => cluster.self.id);
  await d.place(e, { left: 300, top: 420 });
  check('and a window that moves is still followed', await until(c, (id) => cluster.known.get(id)?.frame.x === 300, moved));

  // The real page: making its window shorter or taller must not throw the reader out of the section.
  await Promise.all([c, e, next, idle].map((p) => p.close()));
  const site = await d.open('/', { left: 0, top: 0, width: 1100, height: 880 });
  await site.waitForTimeout(1500);
  await site.evaluate(() => document.querySelector('#cluster').scrollIntoView({ behavior: 'instant' }));
  await site.waitForTimeout(2000);
  const at = () => site.evaluate(() => { const r = document.querySelector('#cluster').getBoundingClientRect(); return -r.top / r.height; });
  const places = [await at()];
  for (const height of [620, 900, 500]) { await d.place(site, { height }); await site.waitForTimeout(900); places.push(await at()); }
  check('the page keeps its place when its window changes height', places[0] > 0 && places.every((p) => Math.abs(p - places[0]) < 0.02), places.map((p) => p.toFixed(3)).join(' '));
} catch (e) {
  check('the check itself', false, e.message);
} finally {
  console.log(failed ? `${failed} failed` : 'all ok');
  await d.browser.close();
}
process.exit(failed ? 1 : 0);
