// @ts-ignore -- @types/node is not installed; run with: node --test src/lib/sim.test.ts
import { test } from 'node:test';
// @ts-ignore
import assert from 'node:assert/strict';
import { simulate, MAX_USERS, type SimInput } from './sim.ts';

const off: SimInput = { users: 1, batching: false, prefixCache: false, quantised: false, smallModelShare: 0 };
const run = (o: Partial<SimInput>) => simulate({ ...off, ...o });
const bools = [false, true];
const shares = [0, 0.25, 0.5, 0.75, 1];
const all: SimInput[] = [];
for (let users = 1; users <= MAX_USERS; users++)
  for (const batching of bools) for (const prefixCache of bools) for (const quantised of bools)
    for (const smallModelShare of shares) all.push({ users, batching, prefixCache, quantised, smallModelShare });
const atMost = (a: number, b: number, note: unknown) => assert.ok(a <= b + 1e-9, `${a} > ${b} ${JSON.stringify(note)}`);

test('every setting stays in bounds', () => {
  for (const i of all) {
    const r = simulate(i);
    for (const v of Object.values(r)) assert.ok(Number.isFinite(v) && v >= 0, JSON.stringify([i, r]));
    assert.ok(r.firstToken > 0 && r.tokensPerSecond > 0 && r.perUser > 0 && r.tokensBilled > 0);
    atMost(r.memoryUsed, 1, i);
    assert.ok(Number.isInteger(r.waiting) && r.waiting < i.users);
  }
});

test('more users never means a shorter wait or less total output', () => {
  for (const i of all.filter((i) => i.users < MAX_USERS && i.smallModelShare === 0)) {
    const a = simulate(i), b = simulate({ ...i, users: i.users + 1 });
    atMost(a.firstToken, b.firstToken, i);
    atMost(a.tokensPerSecond, b.tokensPerSecond, i);
    atMost(a.waiting, b.waiting, i);
    atMost(b.perUser, a.perUser, i);
  }
});

test('each switch pushes the right way at every setting', () => {
  for (const i of all) {
    const r = simulate(i);
    if (!i.batching) {
      const b = simulate({ ...i, batching: true });
      atMost(r.tokensPerSecond, b.tokensPerSecond, i);
      atMost(b.waiting, r.waiting, i);
      atMost(b.perUser, r.perUser, i);
    }
    if (!i.prefixCache) {
      const c = simulate({ ...i, prefixCache: true });
      atMost(c.firstToken, r.firstToken, i);
      assert.ok(c.tokensBilled < r.tokensBilled);
      atMost(c.waiting, r.waiting, i);
    }
    if (!i.quantised) {
      const q = simulate({ ...i, quantised: true });
      atMost(q.waiting, r.waiting, i);
      atMost(r.tokensPerSecond, q.tokensPerSecond, i);
      assert.equal(q.tokensBilled, r.tokensBilled);
    }
    if (i.smallModelShare < 1) {
      const s = simulate({ ...i, smallModelShare: i.smallModelShare + 0.25 });
      assert.ok(s.tokensBilled < r.tokensBilled);
      atMost(s.memoryUsed, r.memoryUsed, i);
      if (i.batching) { atMost(s.firstToken, r.firstToken, i); atMost(s.waiting, r.waiting, i); }
    }
  }
});

test('extremes', () => {
  const { memoryUsed, waiting } = run({});
  assert.equal(waiting, 0);
  assert.deepEqual(run({ batching: true }), run({})); // one user has nobody to share with
  const full = run({ users: MAX_USERS, batching: true });
  assert.ok(full.waiting > 0 && full.memoryUsed > 0.9);
  assert.ok(run({ users: MAX_USERS, batching: true, quantised: true }).waiting < full.waiting);
  assert.equal(run({ users: MAX_USERS, batching: true, smallModelShare: 1 }).waiting, 0);
  assert.ok(run({ smallModelShare: 1 }).memoryUsed < memoryUsed);
  assert.deepEqual(run({ users: 1e6, smallModelShare: 9 }), run({ users: MAX_USERS, smallModelShare: 1 }));
});
