const assert = require('node:assert/strict');
const { readFile, mkdir } = require('node:fs/promises');
const { extname, resolve } = require('node:path');
const { before, after, afterEach, test } = require('node:test');
const { chromium } = require('playwright');

const root = resolve(__dirname, '..');
const pages = [];
let browser;

before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
});
afterEach(async () => {
  while (pages.length) await pages.pop().close();
});
after(async () => browser?.close());

const types = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png',
};

async function open(width, height, options = {}, handleAPI) {
  const page = await browser.newPage({ viewport: { width, height }, ...options });
  pages.push(page);
  await page.route('http://ravi.test/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/inforavi/api/')) {
      assert.ok(handleAPI, 'No API request is expected');
      return handleAPI(route, url);
    }
    const asset = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    try {
      await route.fulfill({ contentType: types[extname(asset)], body: await readFile(resolve(root, asset)) });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await route.fulfill({ status: 404 });
    }
  });
  await page.goto('http://ravi.test/');
  return page;
}

const touch = { hasTouch: true, isMobile: true };
const intro = '#viewportIntro';
const publicList = '#viewportLeaderboardList';

test('phone, tablet and undersized desktop viewports show the alternative', async () => {
  for (const [width, height] of [[360,640], [390,844], [430,932], [844,390], [768,1024], [1024,768], [1100,650]]) {
    const page = await open(width, height, width === 1100 ? {} : touch);
    assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [width, height]);
    await page.locator(intro).waitFor({ state: 'visible' });
    await page.getByRole('heading', { name: 'IGRAJ ME NA RAČUNALNIKU!' }).waitFor({ state: 'visible' });
    await page.locator('.app-shell').waitFor({ state: 'hidden' });
    await page.locator('#testRoomJump').waitFor({ state: 'hidden' });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.close();
  }
});

test('touch-only input stays gated across rotation and at desktop dimensions', async () => {
  const page = await open(390, 844, touch);
  for (const [width, height] of [[844,390], [1280,650], [1920,1080]]) {
    await page.setViewportSize({ width, height });
    await page.locator(intro).waitFor({ state: 'visible' });
    await page.locator('#startBtn').waitFor({ state: 'hidden' });
  }
  for (let i = 0; i < 5; i++) await page.touchscreen.tap(10, 10);
  assert.equal(await page.locator('#testRoomJump').evaluate((element) => element.hidden), true);
});

test('desktop and hybrid input can start a normal mission', async () => {
  for (const [width, height] of [[1199,650], [1280,650], [1920,1080]]) {
    const page = await open(width, height);
    if (width === 1920) {
      await page.addInitScript(() => Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 }));
      await page.reload();
    }
    await page.locator(intro).waitFor({ state: 'hidden' });
    await page.locator('#startBtn').click();
    await page.locator('#screenStory').waitFor({ state: 'visible' });
    await page.close();
  }
});

test('resizing preserves the active desktop room, elapsed time and neutral movement', async () => {
  const page = await open(1280, 650);
  await page.clock.install();
  await page.evaluate(() => {
    openModule(0);
    document.getElementById('startCatchGame').click();
  });
  const start = await page.evaluate(() => roomTiming.startedAt[0]);
  await page.keyboard.down('ArrowLeft');
  await page.setViewportSize({ width: 1280, height: 649 });
  await page.locator('#viewportMissionNotice').waitFor({ state: 'visible' });
  const position = await page.evaluate(() => catchPlayerX);
  const elapsed = await page.evaluate(() => getRoomElapsedMs(0));
  await page.keyboard.down('ArrowRight');
  await page.clock.runFor(1200);
  assert.equal(await page.evaluate(() => catchPlayerX), position);
  assert.ok(await page.evaluate(() => getRoomElapsedMs(0)) >= elapsed + 1199);

  await page.setViewportSize({ width: 1280, height: 650 });
  await page.locator('#screenTask1').waitFor({ state: 'visible' });
  await page.locator('#viewportMissionNotice').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => roomTiming.startedAt[0]), start);
  assert.deepEqual(await page.evaluate(() => catchKeys), { left: false, right: false });
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.up('ArrowRight');
  await page.keyboard.down('ArrowRight');
  await page.clock.runFor(200);
  assert.ok(await page.evaluate(() => catchPlayerX) > position);
});

test('the mobile leaderboard uses public GET scopes, handles loading and returns to the introduction', async () => {
  const requests = [];
  let releaseToday;
  const waitingForToday = new Promise((resolve) => { releaseToday = resolve; });
  let todayCount = 0;
  const page = await open(390, 844, touch, async (route, url) => {
    const scope = url.searchParams.get('scope');
    requests.push([route.request().method(), url.pathname, scope]);
    if (scope === 'today' && ++todayCount === 1) await waitingForToday;
    const top = scope === 'all'
      ? [
        { nickname: 'RAVI_RAVNE', total_ms: 65000 },
        { nickname: 'Korošec', total_ms: 77800 },
        { nickname: 'GorskiRAVI', total_ms: 85100 },
      ]
      : [
        { nickname: 'RAVI_DANES', total_ms: 82500 },
        { nickname: 'Tina', total_ms: 91200 },
        { nickname: 'Bitko', total_ms: 107800 },
      ];
    await route.fulfill({ json: { top } });
  });

  const screenshotDir = process.env.RAVI_MOBILE_SCREENSHOTS;
  if (screenshotDir) {
    await mkdir(screenshotDir, { recursive: true });
    await page.screenshot({ path: resolve(screenshotDir, 'mobile-introduction.png'), animations: 'disabled', fullPage: true });
  }
  await page.getByRole('button', { name: 'OGLEJ SI LESTVICO' }).tap();
  try {
    await page.locator(publicList).getByText('NALAGAM LESTVICO').waitFor();
    await page.getByRole('button', { name: 'VSI ČASI' }).tap();
    await page.locator(publicList).getByText('RAVI_RAVNE').waitFor();
    await page.locator(publicList).getByText('01:05.0').waitFor();
    assert.equal(await page.locator(publicList).locator('.leaderboard-rank').first().textContent(), '1.');
    if (screenshotDir) await page.screenshot({ path: resolve(screenshotDir, 'mobile-vsi-casi.png'), fullPage: true });
  } finally {
    releaseToday();
  }
  assert.match(await page.locator(publicList).textContent(), /RAVI_RAVNE/);
  await page.getByRole('button', { name: 'DANES' }).tap();
  await page.locator(publicList).getByText('RAVI_DANES').waitFor();
  await page.locator(publicList).getByText('01:22.5').waitFor();
  if (screenshotDir) await page.screenshot({ path: resolve(screenshotDir, 'mobile-danes.png'), fullPage: true });
  assert.equal(await page.getByRole('textbox').count(), 0);
  await page.getByRole('button', { name: 'NAZAJ' }).tap();
  await page.locator(intro).waitFor({ state: 'visible' });
  assert.deepEqual(requests, ['today','all','today'].map((scope) => ['GET','/inforavi/api/leaderboard',scope]));
});

test('the mobile leaderboard shows empty and error states', async () => {
  const page = await open(360, 640, touch, async (route, url) => {
    if (url.searchParams.get('scope') === 'all') return route.fulfill({ status: 503 });
    return route.fulfill({ json: { top: [] } });
  });
  await page.getByRole('button', { name: 'OGLEJ SI LESTVICO' }).tap();
  await page.locator(publicList).getByText('Na lestvici še ni rezultatov.').waitFor();
  await page.getByRole('button', { name: 'VSI ČASI' }).tap();
  await page.locator(publicList).getByText('Lestvice trenutno ni mogoče doseči.').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test('resizing back to desktop closes the mobile leaderboard and cancels its request', async () => {
  let finishRequest;
  const waiting = new Promise((resolve) => { finishRequest = resolve; });
  const page = await open(1100, 650, {}, async (route) => {
    await waiting;
    await route.fulfill({ json: { top: [{ nickname: 'Pozni rezultat', total_ms: 45000 }] } });
  });

  await page.getByRole('button', { name: 'OGLEJ SI LESTVICO' }).click();
  await page.locator(publicList).getByText('NALAGAM LESTVICO ...').waitFor();
  try {
    await page.setViewportSize({ width: 1199, height: 650 });
    await page.locator('#startBtn').waitFor();
    await page.locator('#viewportLeaderboard').waitFor({ state: 'hidden' });
  } finally {
    finishRequest();
  }
  await page.setViewportSize({ width: 1198, height: 650 });
  await page.locator(intro).waitFor();
  assert.ok(!(await page.locator(publicList).textContent()).includes('Pozni rezultat'));
});
