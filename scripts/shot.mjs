// Scroll the page like a person would and screenshot it.
// node scripts/shot.mjs <path> <outPrefix> [--at 0,0.25,0.5] [--size 1440x900] [--sel #inside] [--reduced]
// --at: fractions of the whole page, or of the element given by --sel. Prints console errors and horizontal overflow.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const [path = '/', out = '.shots/page', ...rest] = process.argv.slice(2);
const opt = (n, d) => (rest.includes(`--${n}`) ? rest[rest.indexOf(`--${n}`) + 1] : d);
const [width, height] = opt('size', '1440x900').split('x').map(Number);
const sel = opt('sel');
mkdirSync(dirname(out), { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width, height }, reducedMotion: rest.includes('--reduced') ? 'reduce' : 'no-preference' });
let errors = 0;
page.on('console', (m) => m.type() === 'error' && (errors++, console.log('console error:', m.text())));
page.on('pageerror', (e) => (errors++, console.log('page error:', e.message)));
await page.goto((process.env.BASE ?? 'http://localhost:4321') + path, { waitUntil: 'load' });
await page.waitForTimeout(1500);
const range = () => page.evaluate((s) => {
  const max = document.documentElement.scrollHeight - innerHeight;
  if (!s) return [0, max];
  const r = document.querySelector(s).getBoundingClientRect();
  return [r.top + scrollY, Math.min(max, Math.max(r.top + scrollY, r.bottom + scrollY - innerHeight))];
}, sel);
for (const f of opt('at', '0,0.25,0.5,0.75,1').split(',').map(Number)) {
  const [a, b] = await range();
  const target = a + (b - a) * f;
  const from = await page.evaluate(() => scrollY);
  for (let i = 1; i <= 12; i++) { await page.evaluate((y) => scrollTo(0, y), from + ((target - from) * i) / 12); await page.waitForTimeout(30); }
  await page.waitForTimeout(1300);
  await page.screenshot({ path: `${out}-${String(Math.round(f * 100)).padStart(3, '0')}.png` });
}
const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
if (over > 0) console.log('horizontal overflow px:', over);
await browser.close();
console.log(errors ? `${errors} error(s)` : 'ok');
process.exit(errors ? 1 : 0);
