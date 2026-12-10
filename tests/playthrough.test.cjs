// Run from the repository root with its Python dependencies and Playwright installed.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, readFile, rm } = require('node:fs/promises');
const { createServer } = require('node:net');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { chromium } = require('playwright');

async function playMission(t, submitScore) {
  const temp = await mkdtemp(join(tmpdir(), 'ravi-playthrough-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const origin = `http://127.0.0.1:${port}`;
  const capture = join(temp, 'mail.json');
  const server = spawn(process.env.RAVI_PYTHON || 'python3', [
    '-m', 'tests.playthrough_server', capture, '--port', String(port)
  ], { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  let diagnostics = '';
  server.stderr.on('data', (data) => { diagnostics += data; });
  server.stdout.resume();
  const stopped = once(server, 'exit');
  t.after(async () => { server.kill(); await stopped; });
  for (let attempt = 0; ; attempt += 1) {
    if (await fetch(origin).then((response) => response.ok, () => false)) break;
    assert.ok(attempt < 100 && server.exitCode === null, diagnostics);
    await delay(50);
  }

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error));
  await page.clock.install();
  await page.goto(origin);

  const active = () => page.locator('.screen.active').getAttribute('id');
  const click = (id) => page.locator(`#${id}`).click();
  const advance = (ms) => page.clock.runFor(ms);

  async function enter(room) {
    assert.equal(await active(), 'screenStory');
    await click('enterStoryRoom');
    await advance(650);
    assert.equal(await active(), `screenTask${room}`);
    assert.equal((await page.locator('.screen.active [data-room-time]').textContent()), '00:00.0');
    await click(room === 1 ? 'startCatchGame' : `startTask${room}Game`);
    await advance(500);
    assert.notEqual(await page.locator('.screen.active [data-room-time]').textContent(), '00:00.0');
  }

  async function recover(room, wait = 1900) {
    await advance(wait);
    assert.equal(await active(), 'screenRecovery', `room ${room} recovery`);
    assert.equal(await page.locator('#recoveryModulesStatus').textContent(), `0${room} / 08`);
    assert.deepEqual(await page.evaluate(() => [roomTiming.activeRoom, roomTiming.finished.filter(Boolean).length]), [null, room]);
    await click('continueStory');
  }

  await click('startBtn');
  // Fix only the random falling-item draws, keeping collision and movement real.
  await page.evaluate(() => {
    const random = Math.random;
    let draws = 0;
    Math.random = () => {
      if (!document.getElementById('screenTask1').classList.contains('active')) return random();
      return [0.1, 0.1, 0.5, 0.5][draws++ % 4];
    };
  });
  await enter(1);
  await recover(1, 14000);

  await enter(2);
  for (const key of ['Up', 'Right', 'Up', 'Up', 'Left', 'Up', 'Up', 'Right', 'Up', 'Up']) {
    await page.keyboard.press(`Arrow${key}`);
  }
  await click('runProgramGame');
  await recover(2, 5500);

  await enter(3);
  for (const tag of ['nav', 'h1', 'img', 'p', 'button', 'footer']) {
    await page.locator(`.html-tag[data-tag="${tag}"]`).click();
    await page.locator(`.repair-zone[data-answer="${tag}"]`).click();
  }
  await recover(3, 5500);

  await enter(4);
  await page.selectOption('#filterSpol', 'M');
  await page.selectOption('#filterProgram', 'Računalništvo');
  await page.selectOption('#filterLetnik', '3.');
  await click('sortPointsBtn');
  await click('checkTask4');
  await recover(4);

  await enter(5);
  for (const node of ['router', 'server', 'internet', 'ravi']) {
    await page.locator(`[data-node="${node}"]`).click();
    await advance(625);
  }
  await recover(5);

  await enter(6);
  for (let card = 0; card < 6; card += 1) {
    const sender = await page.locator('#securitySender').textContent();
    const safe = /@facebook\.com>|@accounts\.google\.com>|knjiznica@srednjasolaravne\.si>/.test(sender);
    if (card === 5) assert.match(sender, /mikrosoft\.com/);
    await page.keyboard.press(safe ? 'ArrowRight' : 'ArrowLeft');
    await advance(2560);
  }
  await recover(6);

  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 500));
  await enter(7);
  const position = () => page.evaluate(() => ({ x: runnerState.x, y: runnerState.y, ground: runnerState.onGround }));
  async function moveTo(target, expectedMinimumY = 70) {
    for (let frame = 0; frame < 135; frame += 1) {
      const current = await position();
      if (current.x >= target) {
        assert.ok(current.y >= expectedMinimumY, `at ${target}: ${JSON.stringify(current)}`);
        return;
      }
      await advance(target - current.x > 25 ? 64 : 16);
    }
    assert.fail(`could not reach ${target}: ${JSON.stringify(await position())}`);
  }
  async function jumpAt(target) {
    await moveTo(target);
    assert.equal((await position()).ground, true, `jump at ${target}: ${JSON.stringify(await position())}`);
    await page.keyboard.press('Space');
  }
  await page.keyboard.down('ArrowRight');
  async function landOnPlatformAfter(x) {
    await moveTo(x);
    await page.keyboard.up('ArrowRight');
    await advance(850);
    const landed = await position();
    assert.ok(landed.ground && landed.y >= 161, JSON.stringify(landed));
    await page.keyboard.down('ArrowRight');
  }
  for (const x of [265, 475, 675, 810]) await jumpAt(x);
  await landOnPlatformAfter(850);
  await moveTo(905);
  await page.keyboard.up('ArrowRight');
  await advance(650);
  await page.keyboard.down('ArrowRight');
  for (const x of [970, 1170]) await jumpAt(x);
  await landOnPlatformAfter(1270);
  for (const x of [1300, 1635, 1805, 2010]) await jumpAt(x);
  await moveTo(2216);
  await page.keyboard.up('ArrowRight');
  assert.match(await page.locator('#runnerCodeCount').textContent(), /3 \/ 3/);
  await recover(7, 3200);

  await enter(8);
  for (const animal of ['cat', 'dog']) {
    for (let sample = 1; sample <= 4; sample += 1) {
      await page.locator(`[data-id="${animal}${sample}"]`).dragTo(page.locator(`.ml-dropzone[data-class="${animal}"]`));
      await advance(1100);
    }
  }
  await advance(6000);
  await click('mlContinueAfterError');
  await page.locator('.ml-data-package[data-package="a"]').click();
  await click('mlContinueAfterPackage');
  await advance(13500);
  await recover(8);
  assert.equal(await active(), 'screenFinal');
  await advance(2700);
  await click('finalResultsBtn');
  assert.equal(await active(), 'screenResult');
  const rooms = await page.locator('[data-final-room]').allTextContents();
  assert.equal(rooms.length, 8);
  assert.ok(rooms.every((value) => value !== '00:00.0'));
  assert.equal(await page.evaluate(() => mission.test), false);
  const total = await page.locator('#finalTotalTime').textContent();
  if (submitScore) {
    await page.locator('#leaderboardNickname').fill('PLAYTHROUGH');
    await page.locator('#certificateEmail').fill('player@example.test');
    const scoreRequest = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/leaderboard'));
    const certificate = page.waitForResponse((response) => response.url().endsWith('/certificate'));
    await click('finalNextBtn');
    const score = (await scoreRequest).postDataJSON();
    assert.equal(score.total_ms, score.room_times_ms.reduce((a, b) => a + b, 0));
    const tenths = Math.floor(score.total_ms / 100);
    const minutes = String(Math.floor(tenths / 600)).padStart(2, '0');
    const seconds = String(Math.floor(tenths / 10) % 60).padStart(2, '0');
    assert.equal(total, `${minutes}:${seconds}.${tenths % 10}`);
    assert.equal((await certificate).status(), 200);
    await page.locator('#screenLeaderboard.active').waitFor();
    assert.equal(await page.locator('#leaderboardOwnTime').textContent(), total);
    assert.match(await page.locator('#leaderboardList').textContent(), /PLAYTHROUGH/);
    const mail = JSON.parse(await readFile(capture, 'utf8'));
    assert.deepEqual(mail.recipients, ['player@example.test']);
    assert.ok(mail.pdf);
    assert.ok(mail.body.includes(total));

    await click('newMissionBtn');
  } else {
    const writes = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/inforavi/api/leaderboard')) writes.push(request.url());
    });
    await click('finishWithoutScoreBtn');
    await advance(250);
    assert.deepEqual(writes, []);
    assert.deepEqual((await fetch(origin + '/inforavi/api/leaderboard').then((response) => response.json())).top, []);
    await assert.rejects(readFile(capture, 'utf8'), { code: 'ENOENT' });
  }
  assert.equal(await active(), 'screenIntro');
  assert.equal(await page.evaluate(() => getTotalElapsedMs()), 0);
  assert.deepEqual(await page.evaluate(() => modules.map(({ status }) => status)), [
    'ready', 'locked', 'locked', 'locked', 'locked', 'locked', 'locked', 'locked'
  ]);
  assert.equal(await page.locator('.task-start-overlay:not(.hidden), #catchStartOverlay:not(.hidden)').count(), 8);
  assert.equal(await page.locator('.task-restart-btn:not([hidden]), #restartCatchGame:not([hidden])').count(), 0);
  assert.equal(await page.locator('.repair-ravi-photo, .runner-code.collected').count(), 0);
  assert.equal(await page.locator('#leaderboardNickname').inputValue(), '');
  assert.equal(await page.locator('#certificateEmail').inputValue(), '');
  assert.equal(await page.locator('#mlModelStatus').textContent(), 'OFFLINE');
  assert.equal(await page.locator('#finalTotalTime').textContent(), '00:00.0');
  assert.equal(await page.locator('.leaderboard-row, .ravi-message-panel.message-success').count(), 0);
  assert.deepEqual(await page.evaluate(() => [programAttempts, task4Attempts, topologyStage, securityIndex, mlPlaced.size]), [0, 0, 0, 0, 0]);
  await click('startBtn');
  await enter(1);
  assert.deepEqual(errors, []);
}
test('complete eight-room mission, score, PDF email and clean second mission', { timeout: 120000 },
  (t) => playMission(t, true));
test('complete eight-room mission without sharing a score or email', { timeout: 120000 },
  (t) => playMission(t, false));
