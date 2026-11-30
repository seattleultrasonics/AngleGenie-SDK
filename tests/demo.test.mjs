// The demo, end to end, against the simulated AngleGenie in fake-anglegenie.js.
// Run: npm test  (needs Playwright's Chromium: npx playwright install chromium)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO = fs.readFileSync(path.join(root, 'demo/index.html'), 'utf8');
const FAKE = fs.readFileSync(path.join(root, 'tests/fake-anglegenie.js'), 'utf8');

let server;
let browser;
let base;

before(async () => {
  server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(DEMO);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://localhost:${server.address().port}/`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
});

async function openDemo({ fake = true, viewport } = {}) {
  const context = await browser.newContext({ acceptDownloads: true, viewport: viewport ?? { width: 1280, height: 900 } });
  if (fake) await context.addInitScript(FAKE);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  return { page, context, errors };
}

async function connect(page) {
  await page.click('#connectBtn');
  await page.waitForFunction(() => document.getElementById('connState').textContent === 'connected');
  assert.equal(await page.textContent('#dSerial'), 'DDFF823B461A7081');
}

const writes = (page) => page.evaluate(() => window.__ag.writes);

async function recordAndDownload(page, kind) {
  await page.selectOption('#recDur', '5');
  await page.click('#recBtn');
  await page.waitForSelector('#recList li', { timeout: 10_000 });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click(`#recList li:first-child button:text-is("${kind}")`),
  ]);
  return fs.readFileSync(await download.path(), 'utf8');
}

test('the page asks only for the public services', () => {
  // Firmware updates (SMP), settings, device auth and the compatibility service stay out.
  for (const forbidden of ['8d53dc1d', '7f8a0008', '7f8a0009', '7f8a000a', '7f8a000b', '7f8a000c', '12345678-1234']) {
    assert.ok(!DEMO.toLowerCase().includes(forbidden), `demo mentions ${forbidden}`);
  }
  for (const op of ['0x03', '0x05', '0x06', '0x14', '0x42']) {
    assert.ok(!new RegExp(`OP[^\\n]*${op}`).test(DEMO), `demo defines opcode ${op}`);
  }
});

test('connects, shows the unit and every live reading', async () => {
  const { page, context, errors } = await openDemo();
  await connect(page);
  const req = await page.evaluate(() => window.__ag.requests[0]);
  assert.deepEqual(req.optionalServices.sort(), ['7f8a0001-9b3c-4d2e-a1f5-6c8d9e0b1a2f', 'battery_service', 'device_information'].sort());

  assert.equal(await page.textContent('#dUnit'), '7081');
  // The SDK block stays at the top, connected or not, and opens GitHub in a new tab
  // so the Bluetooth link survives.
  assert.equal(await page.isVisible('#sdk'), true);
  assert.equal(await page.getAttribute('#githubLink', 'href'), 'https://github.com/seattleultrasonics/AngleGenie-SDK');
  assert.equal(await page.getAttribute('#githubLink', 'target'), '_blank');
  assert.equal(await page.textContent('#dFw'), '0.7.10');
  assert.equal(await page.textContent('#dModel'), 'Seattle Ultrasonics AG-01');
  assert.equal(await page.textContent('#dBatt'), '87 %');
  assert.equal(await page.textContent('#dVdd'), '2.950 V');
  assert.equal(await page.textContent('#dTemp'), '24.5 °C');
  assert.equal(await page.textContent('#dRate'), '50.66 Hz');
  assert.equal(await page.textContent('#dFaults'), 'OK');

  // The standard stream is switched on explicitly after connecting.
  assert.deepEqual((await writes(page))[0], [0x01]);

  await page.waitForFunction(() => document.getElementById('aRoll').textContent !== '—');
  await page.waitForFunction(() => document.getElementById('ax').textContent !== '—');
  assert.equal(await page.textContent('#dZero'), 'stored');
  const am = Number(await page.textContent('#am'));
  assert.ok(Math.abs(am - 1) < 0.02, `|a| ${am}`);

  await page.waitForFunction(() => /motion \d/.test(document.getElementById('dRx').textContent), null, { timeout: 5000 });
  const rx = await page.textContent('#dRx');
  const hz = Number(/motion ([\d.]+) Hz/.exec(rx)[1]);
  assert.ok(hz > 8 && hz < 12, rx);

  // Zero: the relative angle appears.
  await page.click('#zeroBtn');
  assert.equal(await page.isVisible('#relBox'), true);
  await page.waitForFunction(() => /^\d+\.\d\d°$/.test(document.getElementById('aRel').textContent));

  // Light and button.
  await page.click('#ledBtn');
  await page.click('#blinkBtn');
  const w = await writes(page);
  assert.deepEqual(w.at(-2), [0x10, 1]);
  assert.deepEqual(w.at(-1), [0x13, 120, 0, 180, 0, 3]);
  await page.evaluate(() => window.__ag.click());
  await page.waitForFunction(() => document.getElementById('clicks').textContent === '1');

  assert.deepEqual(errors, []);
  await context.close();
});

test('records the standard stream to CSV and JSON', async () => {
  const { page, context, errors } = await openDemo();
  await connect(page);
  await page.waitForFunction(() => document.getElementById('ax').textContent !== '—');
  setTimeout(() => page.evaluate(() => window.__ag.click()).catch(() => {}), 1500);
  const csv = await recordAndDownload(page, 'CSV');
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 't_s,index,ax_g,ay_g,az_g,gx_dps,gy_dps,gz_dps,roll_deg,pitch_deg,host_ms');
  const rows = lines.slice(1).map((l) => l.split(','));
  assert.ok(rows.length >= 40 && rows.length <= 60, `${rows.length} rows in 5 s`);
  assert.ok(rows.every((r) => r.length === 11 && r[1] === ''), 'standard rows have no index');
  assert.ok(rows.every((r) => r[8] !== ''), 'every row carries the latest attitude');

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#recList li:first-child button:text-is("JSON")')]);
  const json = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  assert.equal(json.format, 'anglegenie-recording/1');
  assert.equal(json.mode, 'standard');
  assert.equal(json.device.serial, 'DDFF823B461A7081');
  assert.equal(json.device.imu_rate_hz, 50.66);
  assert.equal(json.rows.length, rows.length);
  assert.deepEqual(json.events.map((e) => e.event), ['button_click']);
  assert.match(download.suggestedFilename(), /^anglegenie-7081-\d{4}-\d\d-\d\dT[\d-]+Z\.json$/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('records every sample on the high-rate stream and counts what was lost', async () => {
  const { page, context, errors } = await openDemo();
  await page.evaluate(() => { window.__ag.dropFrames = new Set([40, 41]); });
  await connect(page);
  await page.click('#modeFast');
  await page.waitForFunction(() => document.getElementById('modeFast').getAttribute('aria-pressed') === 'true');
  assert.deepEqual((await writes(page)).at(-1), [0x16, 1]);
  await page.waitForTimeout(400);

  const csv = await recordAndDownload(page, 'CSV');
  const rows = csv.trim().split('\n').slice(1).map((l) => l.split(',').map(Number));
  // ~50 Hz for 5 s. At MTU 76 a frame holds 4 samples, ~12.7 frames/s: frames 40 and 41
  // (~3.2 s after the switch) fall inside the recording, so 8 samples are lost.
  assert.ok(rows.length >= 220 && rows.length <= 270, `${rows.length} rows`);
  for (let i = 1; i < rows.length; i += 1) {
    const di = rows[i][1] - rows[i - 1][1];
    assert.ok(di >= 1, `index runs forward at row ${i}`);
    assert.ok(Math.abs(rows[i][0] - rows[i - 1][0] - di / 50.66) < 1e-3, `t_s from the unit's clock at row ${i}`);
  }
  const gaps = rows.slice(1).reduce((n, r, i) => n + (r[1] - rows[i][1] - 1), 0);
  assert.equal(gaps, 8);
  assert.match(await page.textContent('#recList li:first-child .meta'), / 8 lost$/);
  assert.ok(rows.every((r) => Number.isFinite(r[8]) && Math.abs(r[8]) <= 15.01), 'per-sample roll');

  // Back to the standard stream.
  await page.click('#modeStd');
  await page.waitForFunction(() => document.getElementById('modeStd').getAttribute('aria-pressed') === 'true');
  assert.deepEqual((await writes(page)).at(-1), [0x16, 0]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('power off is acknowledged, then the link closes', async () => {
  const { page, context, errors } = await openDemo();
  await connect(page);
  await page.click('#powerOffBtn');
  await page.waitForSelector('#connectBtn:visible');
  assert.deepEqual((await writes(page)).at(-1), [0x15]);
  assert.equal(await page.textContent('#connState'), 'not connected');
  // Reconnecting does not double the handlers.
  await connect(page);
  await page.evaluate(() => window.__ag.click());
  await page.waitForFunction(() => document.getElementById('clicks').textContent === '1');
  await page.waitForTimeout(300);
  assert.equal(await page.textContent('#clicks'), '1');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the hosted build runs under its own CSP', async () => {
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-site-'));
  execFileSync(process.execPath, [path.join(root, 'tools/build-site.mjs'), dir]);
  const headers = {};
  for (const line of fs.readFileSync(path.join(dir, '_headers'), 'utf8').split('\n')) {
    const m = /^\s+([\w-]+):\s*(.+)$/.exec(line);
    if (m) headers[m[1]] = m[2];
  }
  assert.match(headers['Content-Security-Policy'], /script-src 'sha256-[^']+'; style-src 'sha256-/);
  const site = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
    res.end(fs.readFileSync(path.join(dir, 'index.html')));
  });
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
  const context = await browser.newContext();
  try {
    await context.addInitScript(FAKE);
    const page = await context.newPage();
    const problems = [];
    page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(`http://localhost:${site.address().port}/`);
    await page.click('#connectBtn');
    await page.waitForFunction(() => document.getElementById('ax').textContent !== '—', null, { timeout: 5000 })
      .catch(() => assert.fail(`the page did not run: ${problems.join(' | ')}`));
    await page.click('#zeroBtn');
    await page.waitForTimeout(500);
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
    site.closeAllConnections();
    site.close();
  }
});

test('says so when the browser has no Bluetooth', async () => {
  const context = await browser.newContext();
  await context.addInitScript(() => { Object.defineProperty(navigator, 'bluetooth', { value: undefined, configurable: true }); });
  const page = await context.newPage();
  await page.goto(base);
  assert.equal(await page.isVisible('#unsupported'), true);
  assert.equal(await page.isDisabled('#connectBtn'), true);
  await context.close();
});

test('fits a phone screen without sideways scrolling', async () => {
  const { page, context } = await openDemo({ viewport: { width: 375, height: 800 } });
  await connect(page);
  await page.waitForFunction(() => document.getElementById('ax').textContent !== '—');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `${overflow}px of sideways scroll`);
  if (process.env.SCREENSHOTS) {
    await page.waitForTimeout(3000);
    await page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'demo-phone.png'), fullPage: true });
  }
  await context.close();
});

test('screenshot (desktop)', { skip: !process.env.SCREENSHOTS }, async () => {
  const { page, context } = await openDemo();
  await connect(page);
  await page.click('#zeroBtn');
  await page.click('#ledBtn');
  await page.waitForTimeout(4000);
  await page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'demo-desktop.png'), fullPage: true });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'demo-desktop-dark.png'), fullPage: true });
  await context.close();
});
