// Several real browser windows, photographed together as one desktop. Headless.
// import { desktop } from './windows.mjs'   or   node scripts/windows.mjs <outPrefix>   for a quick look.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const BASE = process.env.BASE ?? 'http://localhost:4321';

export async function desktop({ width = 1600, height = 900, reduced = false } = {}) {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader', '--window-size=800,800', `--screen-info={${width}x${height}}`] });
  const context = await browser.newContext({ viewport: null, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const windows = []; // bottom to top
  let errors = 0;
  context.on('page', (p) => {
    windows.push(p);
    p.on('close', () => windows.splice(windows.indexOf(p), 1));
    p.on('pageerror', (e) => (errors++, console.log('page error:', e.message)));
    p.on('console', (m) => m.type() === 'error' && (errors++, console.log('console error:', m.text())));
  });
  /** Moves and sizes a window: { left, top, width, height } in screen pixels, frame included. */
  async function place(page, bounds) {
    const s = await context.newCDPSession(page);
    const { windowId } = await s.send('Browser.getWindowForTarget');
    await s.send('Browser.setWindowBounds', { windowId, bounds });
    await s.detach();
    await page.waitForTimeout(120);
  }
  /** Opens a window on a path, placed at bounds. */
  async function open(path, bounds) {
    const page = await context.newPage();
    // newPage may add a tab to an existing window; a separate window is what we need
    const opener = windows[0];
    if (page !== opener) {
      await page.close();
      const [popup] = await Promise.all([
        context.waitForEvent('page'),
        opener.evaluate((u) => void window.open(u, '', 'popup,width=700,height=600'), BASE + path),
      ]);
      await popup.waitForLoadState();
      await place(popup, bounds);
      return popup;
    }
    await page.goto(BASE + path, { waitUntil: 'load' });
    await place(page, bounds);
    return page;
  }
  /** Photographs every window and lays the pictures out where the windows are on the screen. */
  async function shot(file) {
    mkdirSync(dirname(file), { recursive: true });
    const shots = await Promise.all(windows.map(async (p) => ({
      png: (await p.screenshot()).toString('base64'),
      g: await p.evaluate(() => ({ x: screenX, y: screenY, w: outerWidth, bar: outerHeight - innerHeight, iw: innerWidth, ih: innerHeight })),
    })));
    const board = await browser.newPage({ viewport: { width, height } });
    await board.setContent(`<body style="margin:0;background:#8a93a0">${shots.map(({ png, g }) =>
      `<div style="position:absolute;left:${g.x}px;top:${g.y}px;outline:1px solid #0006;box-shadow:0 8px 40px #0006"><div style="height:${g.bar}px;background:#d5d8dc"></div><img style="display:block;width:${g.iw}px;height:${g.ih}px" src="data:image/png;base64,${png}"></div>`).join('')}`);
    await board.screenshot({ path: file });
    await board.context().close();
  }
  return { browser, context, windows, open, place, shot, errors: () => errors };
}

if (process.argv[1]?.endsWith('windows.mjs')) {
  const out = process.argv[2] ?? '.shots/windows/quick';
  const d = await desktop();
  const a = await d.open('/machine', { left: 40, top: 60, width: 700, height: 640 });
  await d.open('/machine', { left: 860, top: 200, width: 640, height: 600 });
  await a.waitForTimeout(3500);
  for (let i = 0; i < 3; i++) { await d.shot(`${out}-${i}.png`); await a.waitForTimeout(350); }
  console.log(d.errors() ? `${d.errors()} error(s)` : 'ok');
  await d.browser.close();
}
