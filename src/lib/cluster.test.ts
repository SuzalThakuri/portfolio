// @ts-ignore -- @types/node is not installed; run with: node --test src/lib/cluster.test.ts
import { test } from 'node:test';
// @ts-ignore
import assert from 'node:assert/strict';
import { lane, now, parse, replaces, rescue, spot, tokensIn, touching, travelTime, zoomNear, type Flight, type Machine } from './cluster.ts';

const machine = (id: string, x: number, y = 100, w = 700, h = 600): Machine =>
  ({ id, joined: 1, view: { x, y: y + 80, w, h: h - 80 }, frame: { x, y, w, h }, port: { x: x + w / 2, y: y + 380 }, size: 300, load: 0 });
const known = new Map([machine('a', 0), machine('b', 900, 250), machine('c', 100, 800)].map((m) => [m.id, m]));
const [a, b] = [known.get('a')!, known.get('b')!];
const flight = (o: Partial<Flight> = {}): Flight =>
  ({ id: 'j/0', job: 'j', leg: 0, from: 'a', to: 'b', born: 1000, travel: 1200, bend: 0.3, kind: 'question', ...o });
const far = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y);

test('a flight leaves one port, enters the other, and moves smoothly as one train', () => {
  const f = flight();
  assert(far(spot(f, known, 1000)!, a.port) < 1e-6);
  assert.equal(spot(f, known, 900)!.scale, 0);
  for (let i = 0; i < tokensIn(f); i++) {
    assert(far(spot(f, known, 2200, i)!, b.port) < 1e-6);
    assert.equal(spot(f, known, 2200, i)!.scale, 0);
    for (let t = 1000; t < 2200; t += 16) assert(far(spot(f, known, t, i)!, spot(f, known, t + 16, i)!) < 40);
  }
  const gaps = [0, 1, 2, 3].map((i) => far(spot(f, known, 1600, i)!, spot(f, known, 1600, i + 1)!));
  assert(Math.max(...gaps) / Math.min(...gaps) < 1.2);
});

test('there and back are two tracks, and an unknown machine draws nothing', () => {
  assert(far(lane(a.port, b.port, 0.3, 0.5), lane(b.port, a.port, 0.3, 0.5)) > 200);
  assert.equal(spot(flight({ to: 'x' }), known, 1500), undefined);
  assert.equal(travelTime(a.port, a.port), 700);
  assert.equal(travelTime(a.port, { x: 9999, y: 0 }), 1600);
});

test('a rescue takes over every token where it is, at the speed it had, and ends at home', () => {
  for (const [f, home] of [[flight(), 'a'], [flight({ kind: 'answer' }), 'c'], [flight({ kind: 'letter', letter: 'x' }), 'a']] as const) {
    for (const t of [1300, 1600, 1900]) {
      const r = rescue(f, home, known, t), out = [...Array(tokensIn(f)).keys()].filter((i) => { const p = spot(f, known, t, i)!; return p.scale || p.progress; });
      assert.equal(r.start?.length, out.length);
      out.forEach((i, n) => {
        assert(far(spot(f, known, t, i)!, spot(r, known, t, n)!) < 0.01);
        assert(far(spot(f, known, t + 8, i)!, spot(r, known, t + 8, n)!) < 2);
        assert(far(spot(r, known, t + r.travel, n)!, known.get(home)!.port) < 0.01);
      });
      assert.equal(r.done, f.kind !== 'question' || undefined);
      const again = rescue(r, 'c', known, t + 300); // and home can die too
      assert(far(spot(r, known, t + 300, 0)!, spot(again, known, t + 300, 0)!) < 0.01);
    }
  }
  assert.equal(rescue(flight(), 'a', known, 1000).travel, 0); // nothing had left yet
  const held = rescue(flight(), 'a', known, 5000, 1);
  assert.deepEqual([held.from, held.to, held.born, held.start], ['b', 'a', 5110, undefined]);
});

test('versions of a job settle the same way in any order', () => {
  const v = [flight(), flight({ leg: 1, kind: 'answer', to: 'a' }), flight({ leg: 1, kind: 'rescue', to: 'c' }), flight({ leg: 1, kind: 'rescue', to: 'a' })];
  const settle = (order: Flight[]) => order.reduce<Flight | undefined>((x, f) => (replaces(f, x) ? f : x), undefined);
  for (const order of [v, v.toReversed(), [v[2], v[0], v[3], v[1]], [v[1], v[3], v[2], v[0]]]) assert.equal(settle(order), v[3]);
});

test('messages survive a round trip, and nonsense does not get in', () => {
  const good = { hello: true, machine: a, jobs: [flight({ born: now() }), flight({ born: now(), kind: 'letter', letter: '\u{1F469}\u200d\u{1F4BB}' })], ghosts: [b] };
  assert.deepEqual(parse(good), JSON.parse(JSON.stringify(good), undefined) && { ...good, jobs: good.jobs.map((f) => ({ ...f, letter: f.letter, done: undefined, start: undefined })) });
  for (const bad of [null, 1, 'x', [], { machine: { ...a, size: NaN } }, { machine: { ...a, id: '<b>' } }, { machine: { ...a, view: null } }, { machine: { ...a, size: 1e9 } }]) assert.equal(parse(bad).machine, undefined);
  for (const bad of [{ born: 5 }, { born: NaN }, { travel: 1e9 }, { kind: 'toString' }, { kind: 'letter' }, { letter: 'x'.repeat(99) }, { start: [] }, { start: Array(99).fill({}) }, { start: [{ x: 1 }] }, { from: 7 }])
    assert.deepEqual(parse({ jobs: [{ ...flight({ born: now() }), ...bad }] }).jobs, []);
});

test('windows touch, and browser zoom is recognised', () => {
  assert(touching(a, machine('d', 720)));
  assert(!touching(a, machine('d', 730)));
  assert(!touching(a, machine('d', 710, 730)));
  assert(touching(a, machine('d', 300, 710)));
  assert(!touching(a, machine('d', 100, 200, 300, 200))); // one inside the other
  assert(!touching(a, machine('d', 600)));
  assert.equal(zoomNear(700 / 636), 1.1);
  assert.equal(zoomNear(1000 / 984), 1);
  assert.equal(zoomNear(1000 / 730), undefined);
});

test('the clock is the system clock, and never steps by much', () => {
  let last = now(), off = 0;
  for (let i = 0; i < 1e5; i++) { const t = now(); off += +(t < last - 0.01 || Math.abs(t - Date.now()) > 2.5); last = t; }
  assert(off < 20, `${off}`); // a busy computer may pause between two readings
});
