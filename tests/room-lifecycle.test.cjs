// With Playwright and Chromium installed:
// CHROMIUM_PATH=/usr/bin/chromium node --test tests/room-lifecycle.test.cjs
// Omit CHROMIUM_PATH to use Playwright's installed Chromium.
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { resolve, extname } = require('node:path');
const { before, after, beforeEach, afterEach, test } = require('node:test');
const { chromium } = require('playwright');

const root = resolve(__dirname, '..');
let browser;
let page;
let errors;

before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
});

after(async () => browser?.close());

beforeEach(async () => {
  errors = [];
  page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.on('pageerror', (error) => errors.push(error));
  await page.clock.install();
  await page.route('http://ravi.test/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const asset = path === '/' ? 'index.html' : path.slice(1);
    const types = {
      '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
      '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png',
    };
    try {
      await route.fulfill({ contentType: types[extname(asset)], body: await readFile(resolve(root, asset)) });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await route.fulfill({ status: 404 });
    }
  });
  await page.goto('http://ravi.test/');
});

afterEach(async () => {
  await page.close();
  assert.deepEqual(errors, []);
});

function openRoom(index, startButton) {
  return page.evaluate(({ index, startButton }) => {
    openModule(index);
    document.getElementById(startButton).click();
  }, { index, startButton });
}

function click(id) {
  return page.evaluate((id) => document.getElementById(id).click(), id);
}

function activeScreen() {
  return page.locator('.screen.active').getAttribute('id');
}

test('room 2 restart invalidates an old program even when another run has started', async () => {
  await openRoom(1, 'startTask2Game');
  await page.evaluate(() => {
    programCommands = [...programSolution];
    runProgramGame();
  });
  await page.clock.runFor(250);
  await click('restartTask2');
  const elapsed = await page.evaluate(() => roomTiming.elapsed[1]);
  await page.clock.runFor(50);
  assert.equal(await page.evaluate(() => getRoomElapsedMs(1)), elapsed);
  await click('startTask2Game');
  await page.evaluate(() => {
    programCommands = ['F'];
    runProgramGame();
  });
  await page.clock.runFor(150);
  assert.deepEqual(await page.evaluate(() => [programAttempts, programRunning]), [0, true]);
  await page.clock.runFor(400);
  assert.deepEqual(await page.evaluate(() => [programAttempts, programRunning]), [1, false]);
  assert.ok(await page.evaluate(() => getRoomElapsedMs(1)) > elapsed);
});

test('room 3 restart cancels the victory reveal and restores the image placeholder', async () => {
  await openRoom(2, 'startTask3Game');
  await page.evaluate(() => {
    document.querySelectorAll('.repair-zone').forEach((zone) => tryHtmlRepair(zone.dataset.answer, zone));
  });
  assert.equal(await page.locator('.repair-ravi-photo').count(), 1);
  await click('resetTask3');
  await page.clock.runFor(2600);
  assert.equal(await activeScreen(), 'screenTask3');
  assert.equal(await page.locator('.repair-ravi-photo').count(), 0);
  assert.equal((await page.locator('.repair-image-placeholder').innerText()).trim(), 'SLIKA MANJKA');
  assert.equal(await page.locator('#htmlFinalPreview.hidden').count(), 1);
  await click('startTask3Game');
  assert.equal(await activeScreen(), 'screenRecovery');
});

test('room 5 restart cancels an in-flight packet hop', async () => {
  await openRoom(4, 'startTask5Game');
  await page.evaluate(() => chooseTopologyNode('router'));
  assert.equal(await page.evaluate(() => topologyMoving), true);
  await click('resetTask5');
  await page.clock.runFor(1400);
  assert.deepEqual(await page.evaluate(() => [topologyStage, topologyCurrent, topologyMoving]), [0, 'pc', false]);
});

test('room 6 Back cancels the old card advance after re-entry', async () => {
  await openRoom(5, 'startTask6Game');
  await page.evaluate(() => classifySecurityMessage(activeSecurityMessages[0].safe ? 'safe' : 'danger'));
  assert.equal(await page.evaluate(() => securityLocked), true);
  await click('backHub6');
  await openRoom(5, 'startTask6Game');
  await page.clock.runFor(2900);
  assert.equal(await activeScreen(), 'screenTask6');
  assert.deepEqual(await page.evaluate(() => [securityIndex, securityLocked]), [0, false]);
  assert.match(await page.evaluate(() => activeSecurityMessages.at(-1).sender), /mikrosoft\.com/);
});

test('room 6 restart prevents the previous response from unlocking a new one', async () => {
  await openRoom(5, 'startTask6Game');
  await page.evaluate(() => classifySecurityMessage(activeSecurityMessages[0].safe ? 'danger' : 'safe'));
  await page.clock.runFor(500);
  await click('resetTask6');
  await click('startTask6Game');
  await page.evaluate(() => classifySecurityMessage(activeSecurityMessages[0].safe ? 'safe' : 'danger'));
  await page.clock.runFor(2400);
  assert.deepEqual(await page.evaluate(() => [securityIndex, securityLocked]), [0, true]);
  await page.clock.runFor(250);
  assert.deepEqual(await page.evaluate(() => [securityIndex, securityLocked]), [1, false]);
});

test('room 7 restart cancels terminal completion and clears success classes', async () => {
  await openRoom(6, 'startTask7Game');
  await page.evaluate(() => startRunnerExitSequence());
  await page.clock.runFor(600);
  assert.equal(await page.locator('#runnerPlayer.inside-terminal').count(), 1);
  await click('resetTask7');
  await page.clock.runFor(3100);
  assert.equal(await activeScreen(), 'screenTask7');
  assert.equal(await page.locator('.entering-terminal, .inside-terminal, #runnerGoal.entering').count(), 0);
  assert.equal(await page.evaluate(() => modules[6].status), 'locked');
});

test('room 8 restart cancels a pending sample placement', async () => {
  await openRoom(7, 'startTask8Game');
  await page.evaluate(() => placeMLItem('cat1', 'cat'));
  assert.equal(await page.evaluate(() => mlBusy), true);
  await click('resetTask8');
  await page.clock.runFor(1200);
  assert.deepEqual(await page.evaluate(() => [mlPlaced.size, mlBusy, mlStage]), [0, false, 0]);
  assert.equal(await page.locator('#mlSampleAnalysis.hidden').count(), 1);
});

test('inactivity reset cancels room 8 training and clears mission timing', async () => {
  await page.clock.fastForward(179000);
  await openRoom(7, 'startTask8Game');
  await page.evaluate(() => startMLTraining());
  assert.equal(await page.evaluate(() => mlStage), 1);
  await page.clock.runFor(5300);
  assert.equal(await activeScreen(), 'screenIntro');
  assert.deepEqual(await page.evaluate(() => [getTotalElapsedMs(), mlStage, mlPlaced.size]), [0, 0, 0]);
  assert.equal(await page.locator('#mlModelStatus').textContent(), 'OFFLINE');
});

test('full reset cancels pending recovery and an interrupted story entrance', async () => {
  await openRoom(4, 'startTask5Game');
  await page.evaluate(() => finishNetworkGame());
  await page.evaluate(() => resetWholeMission());
  await page.clock.runFor(1900);
  assert.equal(await activeScreen(), 'screenIntro');
  assert.equal(await page.locator('.task-start-overlay:not(.hidden), #catchStartOverlay:not(.hidden)').count(), 8);

  await click('startBtn');
  await click('enterStoryRoom');
  await page.evaluate(() => resetWholeMission());
  await page.clock.runFor(700);
  assert.equal(await activeScreen(), 'screenIntro');
});

test('an uninterrupted program still reaches recovery after the existing delay', async () => {
  await openRoom(1, 'startTask2Game');
  await page.evaluate(() => {
    programCommands = [...programSolution];
    runProgramGame();
  });
  await page.clock.runFor(4200);
  assert.equal(await activeScreen(), 'screenTask2');
  assert.equal(await page.evaluate(() => modules[1].status), 'complete');
  await page.clock.runFor(1500);
  assert.equal(await activeScreen(), 'screenRecovery');
});

async function recordLeaderboardRequests() {
  const requests = [];
  await page.route('**/inforavi/api/leaderboard**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    requests.push([request.method(), path, request.postDataJSON()]);
    await route.fulfill({ json: { ok: true, top: [], certificate_token: 'test-receipt' } });
  });
  return requests;
}

async function revealTestToolbar() {
  const toolbar = page.locator('#testRoomJump');
  assert.equal(await toolbar.isVisible(), false);
  for (let i = 0; i < 4; i += 1) await page.mouse.click(10, 10);
  assert.equal(await toolbar.isVisible(), false);
  assert.equal(await page.evaluate(() => mission.test), false);
  await page.mouse.click(10, 10);
  assert.equal(await toolbar.isVisible(), true);
}

function setResultInputs() {
  return page.evaluate(() => {
    leaderboardNicknameInput.value = 'RAVI';
    certificateEmailInput.value = 'player@example.test';
    updateFinalNextState();
  });
}

test('Result Preview and leaderboard preview only read the leaderboard', async () => {
  const requests = await recordLeaderboardRequests();
  await revealTestToolbar();
  await click('testResultBtn');
  await setResultInputs();
  assert.equal(await page.locator('#certificateEmail').isDisabled(), true);
  assert.match(await page.locator('#finalNextHint').textContent(), /TESTNA MISIJA/);
  await page.evaluate(() => submitLeaderboardResult());
  await click('newMissionBtn');
  await revealTestToolbar();
  await Promise.all([
    page.waitForResponse('**/inforavi/api/leaderboard?scope=today'),
    click('testLeaderboardBtn'),
  ]);
  assert.equal(await activeScreen(), 'screenLeaderboard');
  assert.deepEqual(requests.map(([method]) => method), ['GET', 'GET']);
  assert.equal(await page.evaluate(() => mission.test), true);
});

test('room jumps mark the mission and a full reset restores normal score and certificate requests', async () => {
  const requests = await recordLeaderboardRequests();
  await revealTestToolbar();
  await page.locator('[data-test-room="7"]').click();
  assert.equal(await page.evaluate(() => mission.test), true);

  await page.evaluate(() => {
    roomTiming.elapsed.fill(1500);
    document.getElementById('finalResultsBtn').click();
  });
  await setResultInputs();
  await page.evaluate(() => submitLeaderboardResult());
  assert.deepEqual(requests.map(([method]) => method), ['GET']);
  await click('newMissionBtn');
  assert.equal(await activeScreen(), 'screenIntro');
  assert.equal(await page.evaluate(() => mission.test), false);
  assert.equal(await page.locator('#testRoomJump').isVisible(), false);

  await page.evaluate(() => {
    roomTiming.elapsed.fill(1500);
    document.getElementById('finalResultsBtn').click();
  });
  await setResultInputs();
  assert.equal(await page.locator('#certificateEmail').isEnabled(), true);
  await page.evaluate(() => submitLeaderboardResult());
  const submissionId = requests[1][2].submission_id;
  assert.match(submissionId, /^[a-f0-9]{64}$/);
  assert.deepEqual(requests.slice(1), [
    ['POST', '/inforavi/api/leaderboard', { nickname: 'RAVI', room_times_ms: Array(8).fill(1500), total_ms: 12000, submission_id: submissionId }],
    ['POST', '/inforavi/api/leaderboard/certificate', { certificate_token: 'test-receipt', email: 'player@example.test' }],
  ]);
});

test('using a shortcut during a normal save prevents the pending certificate request', async () => {
  const requests = await recordLeaderboardRequests();
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  let started;
  const reachedScore = new Promise((resolve) => { started = resolve; });
  await page.route('**/inforavi/api/leaderboard', async (route) => {
    started();
    await pending;
    await route.fulfill({ json: { top: [], certificate_token: 'test-receipt' } });
  });

  await setResultInputs();
  const submission = page.evaluate(() => submitLeaderboardResult());
  await reachedScore;
  try {
    await click('testResultBtn');
  } finally {
    release();
  }
  await submission;
  assert.equal(await activeScreen(), 'screenResult');
  assert.deepEqual(requests, []);
});

test('older leaderboard responses cannot overwrite the selected tab or reset view', async () => {
  await page.evaluate(() => {
    window.reads = [];
    window.fetch = () => new Promise((resolve) => reads.push(resolve));
    openLeaderboardPreview();
  });
  await click('leaderboardAllBtn');
  await page.evaluate(() => reads[1](Response.json({ top: [{ nickname: 'ALL', total_ms: 12999 }] })));
  await page.locator('.leaderboard-name').getByText('ALL').waitFor();
  await page.evaluate(() => reads[0](Response.json({ top: [{ nickname: 'OLD', total_ms: 10000 }] })));
  assert.match(await page.locator('#leaderboardList').textContent(), /ALL.*00:12\.9/s);
  assert.match(await page.locator('#leaderboardTitle').textContent(), /VSEH/);
  await click('leaderboardTodayBtn');
  await click('newMissionBtn');
  await page.evaluate(() => reads[2](Response.json({ top: [{ nickname: 'RESET', total_ms: 10000 }] })));
  assert.equal(await activeScreen(), 'screenIntro');
  assert.doesNotMatch(await page.locator('#leaderboardList').textContent(), /RESET|OLD/);
});

test('rapid submits and a network retry share one mission submission key', async () => {
  const keys = await page.evaluate(async () => {
    showScreen('screenResult');
    leaderboardNicknameInput.value = 'RAVI';
    roomTiming.elapsed.fill(1500);
    const keys = [];
    window.fetch = async (url, options) => {
      keys.push(JSON.parse(options.body).submission_id);
      if (keys.length === 1) throw new Error('simulated lost response');
      return Response.json({ top: [] });
    };
    await Promise.all([submitLeaderboardResult(), submitLeaderboardResult()]);
    await submitLeaderboardResult();
    await submitLeaderboardResult();
    return keys;
  });
  assert.equal(keys.length, 2);
  assert.match(keys[0], /^[a-f0-9]{64}$/);
  assert.equal(keys[0], keys[1]);
  assert.equal(await activeScreen(), 'screenLeaderboard');
});

test('room 1 stops processing collisions in the frame that completes the room', async () => {
  await openRoom(0, 'startCatchGame');
  await page.evaluate(() => {
    catchScoreValue = catchTargetScore - 1;
    const rect = document.getElementById('catchPlayer').getBoundingClientRect();
    catchObjects = [true, false].map((good) => {
      const el = document.createElement('div');
      el.getBoundingClientRect = () => rect;
      document.getElementById('catchGame').appendChild(el);
      return { good, el, y: 0, speed: 0, label: 'fixture' };
    });
  });
  await page.clock.runFor(50);
  assert.match(await page.locator('#taskFeedback').textContent(), /NALOGA KONČANA/);
  assert.deepEqual(await page.evaluate(() => [catchScoreValue, catchMistakeValue]), [10, 0]);
});

test('room 2 rejects a crash even if the robot is already at the target', async () => {
  await openRoom(1, 'startTask2Game');
  await page.evaluate(() => {
    // Inject an invalid trailing command because the normal command cap is ten.
    programCommands = [...programSolution, 'F'];
    runProgramGame();
  });
  await page.clock.runFor(5800);
  assert.equal(await activeScreen(), 'screenTask2');
  assert.match(await page.locator('#task2Feedback').textContent(), /trčil/);
  assert.equal(await page.evaluate(() => programAttempts), 1);
});

test('reset ignores a pending certificate response and leaves a new mission clean', async () => {
  await page.evaluate(() => {
    showScreen('screenResult');
    leaderboardNicknameInput.value = 'RAVI';
    certificateEmailInput.value = 'local@example.test';
    roomTiming.elapsed.fill(1500);
    window.fetch = (url) => url.endsWith('/certificate')
      ? new Promise((resolve) => { window.completeCertificate = resolve; })
      : Promise.resolve(Response.json({ top: [], certificate_token: 'fixture' }));
    window.pendingSubmission = submitLeaderboardResult();
  });
  await page.waitForFunction(() => typeof window.completeCertificate === 'function');
  await page.evaluate(async () => {
    resetWholeMission();
    completeCertificate(Response.json({ ok: true }));
    await pendingSubmission;
  });
  assert.equal(await activeScreen(), 'screenIntro');
  assert.equal(await page.locator('#leaderboardCertificateStatus').textContent(), '');
  assert.equal(await page.locator('#leaderboardNickname').inputValue(), '');
});
