// With Playwright and Chromium installed:
// CHROMIUM_PATH=/usr/bin/chromium node --test tests/room-lifecycle.test.cjs
// Omit CHROMIUM_PATH to use Playwright's installed Chromium.
const assert = require('node:assert/strict');
const { readFile, mkdir } = require('node:fs/promises');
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
  await page.clock.runFor(5500);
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
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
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
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
  await page.evaluate(() => window.dispatchEvent(new Event('pointerdown')));
  await page.clock.fastForward(179000);
  await openRoom(7, 'startTask8Game');
  await page.evaluate(() => startMLTraining());
  assert.equal(await page.locator('#mlTrainingAnimation.active').count(), 1);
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

test('room 3 shows the finished page for three untimed seconds and cancels recovery on Back', async () => {
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 500));
  async function completePage() {
    await openRoom(2, 'startTask3Game');
    await page.clock.runFor(650);
    await page.evaluate(() => {
      document.querySelectorAll('.repair-zone').forEach((zone) => tryHtmlRepair(zone.dataset.answer, zone));
    });
    const timer = await page.evaluate(() => [roomTiming.finished[2], getRoomElapsedMs(2), getTotalElapsedMs()]);
    assert.equal(timer[0], true);
    await page.clock.runFor(2430);
    assert.equal(await page.locator('#htmlFinalPreview:not(.hidden)').count(), 1);
    assert.match(await page.locator('#task3Feedback').textContent(), /NALOGA KONČANA/);
    assert.match(await page.locator('#raviTask3Text').textContent(), /spet sestavljena/);
    await page.clock.runFor(2850);
    assert.equal(await activeScreen(), 'screenTask3');
    assert.deepEqual(await page.evaluate(() => [roomTiming.finished[2], getRoomElapsedMs(2), getTotalElapsedMs()]), timer);
  }

  await completePage();
  await page.clock.runFor(140);
  assert.equal(await activeScreen(), 'screenRecovery');
  await page.evaluate(() => resetWholeMission());
  await completePage();
  await click('backHub3');
  await page.clock.runFor(6000);
  assert.equal(await activeScreen(), 'screenStory');
});

for (const [width, height] of [[1920,1080], [1600,900], [1366,768], [1280,720], [1280,650], [1199,650]]) {
  test(`desktop mission fits ${width}×${height}`, { timeout: 90000 }, async () => {
    await page.setViewportSize({ width, height });
    const screenshotDir = [650,768].includes(height) && process.env.RAVI_VIEWPORT_SCREENSHOTS;
    if (screenshotDir) await mkdir(screenshotDir, { recursive: true });

    async function check(name, ml = false, phase) {
      const screenshot = ml && screenshotDir;
      if (screenshot) await page.screenshot({
        path: resolve(screenshotDir, `${width}x${height}-${name}.png`), animations: 'disabled',
      });
      const problems = await page.evaluate(({ width, height }) => {
        window.scrollTo({ top: 0, behavior: 'instant' });
        const issues = [];
        const root = document.documentElement;
        if (innerWidth !== width || innerHeight !== height || devicePixelRatio !== 1) issues.push('incorrect viewport');
        if (root.scrollHeight > height || root.scrollWidth > width) {
          issues.push(`page overflow ${root.scrollWidth}×${root.scrollHeight}`);
        }
        const screen = document.querySelector('.screen.active');
        const selectors = [
          'button', '.unified-game-surface', '.start-instruction-list', '.task-goal', '.task-quick-hint',
          '.feedback', '.ravi-message-panel', '.task-timer-panel', '.ml-footer', '.ml-stage-indicator',
          '.ml-phase.active', '.ml-error-explain', '#htmlFinalPreview', '.data-table-wrap',
        ].join(',');
        for (const element of screen.querySelectorAll(selectors)) {
          const style = getComputedStyle(element);
          if (!element.getClientRects().length || style.visibility === 'hidden') continue;
          const { left, right, top, bottom } = element.getBoundingClientRect();
          if (left < -1 || right > width + 1 || top < -1 || bottom > height + 1) {
            issues.push(`${element.id || element.className || element.tagName} ends at ${Math.round(bottom)}`);
          }
        }
        const timer = screen.querySelector('.task-card > .task-timer-panel');
        if (timer?.getClientRects().length) {
          const timerBounds = timer.getBoundingClientRect();
          const title = document.createRange();
          title.selectNodeContents(screen.querySelector('.task-card > h2'));
          const navigation = [...screen.querySelectorAll('.task-actions button')]
            .flatMap((button) => [...button.getClientRects()]);
          for (const bounds of [...title.getClientRects(), ...navigation]) {
            if (bounds.left < timerBounds.right && bounds.right > timerBounds.left &&
                bounds.top < timerBounds.bottom && bounds.bottom > timerBounds.top) {
              issues.push('timer overlaps the room title or navigation');
              break;
            }
          }
        }
        if (screen.id === 'screenTask8') {
          const robot = screen.querySelector('.ml-core-wrap .ravi-stage-image').getBoundingClientRect();
          const speech = screen.querySelector('.ml-ravi-speech').getBoundingClientRect();
          if (robot.bottom > speech.top + 1) issues.push('RAVI overlaps his feedback');
          const final = screen.querySelector('#mlFinalPhase.active');
          if (final) {
            const frame = final.querySelector('.ml-detect-frame').getBoundingClientRect();
            const prediction = final.querySelector('.ml-prediction-panel').getBoundingClientRect();
            if (frame.right > prediction.left) issues.push('the retest prediction overlaps the detection frame');
          }
        }
        return issues;
      }, { width, height });
      assert.deepEqual(problems, [], name);
      if (phase) assert.equal(await page.locator('#mlStageLabel').textContent(), `${phase} / 4`, name);
    }

    await check('intro');
    await page.evaluate(() => showScreen('screenHub'));
    await check('module-hub');
    await page.evaluate(() => showScreen('screenPlaceholder'));
    await check('placeholder');
    for (let room = 0; room < 8; room += 1) {
      await page.evaluate((room) => showStoryRoom(room), room);
      await check(`story-${room + 1}`);
      await page.evaluate((room) => openModule(room), room);
      await check(room === 7 ? '01-instructions' : `instructions-${room + 1}`, room === 7);
      await click(room ? `startTask${room + 1}Game` : 'startCatchGame');
      await check(room === 7 ? '02-classification' : `play-${room + 1}`, room === 7, room === 7 ? 1 : undefined);

      if (room < 7) {
        await page.evaluate((room) => {
          switch (room) {
            case 0: catchMistakeValue += 1; document.getElementById('taskFeedback').textContent = 'Napačno ✕ Napačen predmet.'; break;
            case 1: programCommands = ['F','F','F']; runProgramGame(); break;
            case 2: tryHtmlRepair('img', document.querySelector('.zone-title')); break;
            case 3: checkTask4(); break;
            case 4: chooseTopologyNode('phone'); break;
            case 5: classifySecurityMessage(activeSecurityMessages[0].safe ? 'danger' : 'safe'); break;
            case 6: runnerHit(); break;
          }
        }, room);
        if (room === 1) await page.clock.runFor(1250);
        await check(`feedback-${room + 1}`);
        if (room === 2) {
          await page.evaluate(() => {
            document.querySelectorAll('.repair-zone').forEach((zone) => tryHtmlRepair(zone.dataset.answer, zone));
          });
          await page.clock.runFor(2500);
          await check('completed-website');
        }
        if ([0,1,3,4,5,6].includes(room)) {
          await page.evaluate((room) => {
            switch (room) {
              case 0: finishCatchGame(); break;
              case 1: programCommands = [...programSolution]; runProgramGame(); break;
              case 3:
                document.getElementById('filterSpol').value = 'M';
                document.getElementById('filterProgram').value = 'Računalništvo';
                document.getElementById('filterLetnik').value = '3.';
                sortDataByPoints();
                checkTask4();
                break;
              case 4: finishNetworkGame(); break;
              case 5: finishSecurityGame(); break;
              case 6: finishRunnerGame(); break;
            }
          }, room);
          if (room === 1) await page.clock.runFor(3700);
          await check(`success-${room + 1}`);
        }
      } else {
        await page.evaluate(() => {
          placeMLItem('cat1', 'dog');
        });
        await page.clock.runFor(580);
        await check('03-classification-error', true, 1);
        await page.clock.runFor(600);
        for (const kind of ['cat', 'dog']) {
          for (let sample = 1; sample <= 4; sample += 1) {
            await page.evaluate(({ kind, sample }) => placeMLItem(kind + sample, kind), { kind, sample });
            await page.clock.fastForward(530);
            await page.clock.fastForward(565);
          }
        }
        await check('04-training', true, 1);
        await page.clock.runFor(4400);
        await check('05-first-scan', true, 2);
        await page.clock.runFor(1500);
        await check('06-prediction-error', true, 2);
        await click('mlContinueAfterError');
        await check('07-packages', true, 3);
        await page.evaluate(() => chooseMLPackage('b'));
        await check('08-package-error', true, 3);
        await page.evaluate(() => chooseMLPackage('a'));
        await check('09-package-success', true, 3);
        await click('mlContinueAfterPackage');
        await check('10-new-data-scan', true, 3);
        await page.clock.runFor(4900);
        await check('11-retraining', true, 3);
        await page.clock.runFor(3300);
        await check('12-final-scan', true, 4);
        await page.clock.runFor(1400);
        await check('13-final-success', true, 4);
      }

      await page.evaluate((room) => {
        cancelGameplayWork();
        showRecoveryAfterModule(room);
      }, room);
      await check(`recovery-${room + 1}`, room === 7);
    }

    await page.evaluate(() => startFinalSequence());
    await check('final-boot');
    await page.clock.runFor(2700);
    await check('final-reveal');
    await click('finalResultsBtn');
    await check('result');
    await page.evaluate(() => {
      showScreen('screenLeaderboard');
      renderLeaderboardRows(Array.from({ length: 10 }, (_, index) => ({
        nickname: 'DOLG-VZDEVEK', total_ms: 12345 + index, is_current: index === 4,
      })));
    });
    await check('ten-row-leaderboard');
  });
}
for (const [width, height] of [[1199, 650], [1366, 768], [1920, 1080]]) {
  test(`phase 2 feedback and interactions fit ${width}×${height}`, { timeout: 90000 }, async () => {
    await page.setViewportSize({ width, height });
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
    const directory = width === 1366 && process.env.RAVI_PHASE2_SCREENSHOTS;
    if (directory) await mkdir(directory, { recursive: true });

    async function check(name) {
      const issues = await page.evaluate(({ width, height }) => {
        const { scrollHeight, scrollWidth } = document.documentElement;
        const outside = [];
        if (scrollWidth > width || scrollHeight > height) outside.push(`${scrollWidth}×${scrollHeight}`);
        const selectors = [
          '.feedback', '.speech-box', '.program-command', '.security-reason', '.security-lane',
          '.ml-training-card', '.ml-dropzone', '.start-instruction-list', '.task-actions button'
        ].join(',');
        for (const element of document.querySelectorAll('.screen.active :is(' + selectors + ')')) {
          if (!element.getClientRects().length || getComputedStyle(element).visibility === 'hidden') continue;
          const { left, top, right, bottom } = element.getBoundingClientRect();
          if (left < -1 || top < -1 || right > width + 1 || bottom > height + 1) {
            outside.push(element.id || element.className);
          }
        }
        return outside;
      }, { width, height });
      assert.deepEqual(issues, [], name);
      if (directory) {
        await page.screenshot({ path: resolve(directory, `${name}.png`), animations: 'disabled' });
      }
    }

    await openRoom(0, 'startCatchGame');
    for (const [label, explanation] of [
      ['CPU', /izvaja ukaze/], ['RAM', /začasno hrani/], ['SSD', /po izklopu/]
    ]) {
      await page.evaluate((label) => {
        const item = catchItems.find((entry) => entry.label === label);
        const el = document.createElement('div');
        const player = document.getElementById('catchPlayer');
        el.getBoundingClientRect = () => player.getBoundingClientRect();
        player.parentElement.appendChild(el);
        catchObjects.push({ ...item, el, y: 0, speed: 0 });
      }, label);
      await page.clock.runFor(35);
      assert.match(await page.locator('#raviTaskText').textContent(), explanation);
    }
    await check('01-hardware-ssd');

    await openRoom(1, 'startTask2Game');
    for (const key of ['ArrowUp', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Backspace', 'Backspace']) {
      await page.keyboard.press(key);
    }
    for (let index = 0; index < 8; index += 1) await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await page.clock.runFor(750);
    const failed = page.locator('#programSequence .failed');
    assert.equal(await failed.textContent(), '2. ↑ Naprej');
    assert.match(await page.locator('#task2Feedback').textContent(), /Ukaz 2.*oviro/);
    await check('02-program-collision');
    await page.keyboard.press('Enter');
    await page.clock.runFor(750);
    assert.match(await page.locator('#raviTask2Text').textContent(), /Začnem obrnjen navzgor/);
    await click('clearProgramGame');
    for (const key of ['ArrowLeft', 'ArrowUp', 'Enter']) await page.keyboard.press(key);
    await page.clock.runFor(750);
    assert.match(await page.locator('#task2Feedback').textContent(), /Ukaz 2.*rob mreže/);
    await click('clearProgramGame');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.clock.runFor(400);
    assert.match(await page.locator('#task2Feedback').textContent(), /Po ukazu 1.*še ni na cilju/);
    await page.keyboard.press('Enter');
    await page.clock.runFor(400);
    assert.equal(await failed.count(), 0);
    assert.equal(await page.locator('#programSequence .program-command').count(), 10);
    assert.match(await page.locator('#raviTask2Text').textContent(), /Pripravil sem pravilen program/);
    await click('restartTask2');
    assert.equal(await page.locator('#programSequence .program-command').count(), 0);

    await page.evaluate(() => openModule(2));
    await check('03-web-instructions');
    await click('startTask3Game');
    await page.locator('.html-tag[data-tag="nav"]').dragTo(page.locator('.zone-nav'));
    await page.locator('.zone-nav.fixed').waitFor();
    await page.locator('.html-tag[data-tag="h1"]').click();
    await page.locator('.zone-title').click();
    await page.locator('.zone-title.fixed').waitFor();

    await openRoom(3, 'startTask4Game');
    await page.locator('#filterSpol').selectOption('M');
    await page.locator('#filterProgram').selectOption('Računalništvo');
    await page.locator('#filterLetnik').selectOption('3.');
    await page.locator('#sortPointsBtn').click();
    assert.match(await page.locator('#task4Feedback').textContent(), /prvi tisti z največ točkami/);
    await check('04-data-sorted');

    await openRoom(4, 'startTask5Game');
    const networkFeedback = page.locator('#task5Feedback');
    await page.locator('.topology-node[data-node="phone"]').click();
    assert.match(await networkFeedback.textContent(), /Neposredne povezave ni/);
    assert.match(await page.locator('#raviTask5Text').textContent(), /povezuje črta/);
    await check('05-network-no-link');
    await page.locator('.topology-node[data-node="switch"]').click();
    assert.match(await networkFeedback.textContent(), /napačni smeri/);
    assert.equal(await page.evaluate(() => topologyStage), 0);
    await check('05-network-wrong-direction');

    await openRoom(5, 'startTask6Game');
    await page.evaluate(() => {
      securityIndex = activeSecurityMessages.length - 1;
      renderSecurityMessage();
    });
    await page.locator('#securitySafeBtn').click();
    await page.locator('#securityDangerBtn').click();
    await page.keyboard.press('ArrowLeft');
    assert.deepEqual(await page.evaluate(() => [securityIndex, securityMistakes, securityLocked]), [5, 1, true]);
    assert.match(await page.locator('#securityReason').textContent(), /mikrosoft\.com.*microsoft\.com/);
    await check('06-security-domain-clue');
    await page.clock.runFor(2800);
    await page.locator('#securityDangerBtn').click();
    assert.match(await page.locator('#securityReason').textContent(), /PRAVILNO/);
    await click('resetTask6');
    assert.deepEqual(await page.evaluate(() => [securityIndex, securityMistakes, securityLocked]), [0, 0, false]);
    await page.locator('#securityReason').waitFor({ state: 'hidden' });

    await openRoom(6, 'startTask7Game');
    const hit = (hazard) => page.evaluate((index) => runnerHit(null, runnerHazards[index]), hazard);
    await hit(0);
    await hit(1);
    assert.doesNotMatch(await page.locator('#raviTask7Text').textContent(), /preslednico/);
    await hit(0);
    assert.match(await page.locator('#raviTask7Text').textContent(), /tik pred njo pritisni preslednico/);
    await check('07-runner-jump-hint');
    await click('resetTask7');
    await click('startTask7Game');
    await hit(0);
    assert.doesNotMatch(await page.locator('#raviTask7Text').textContent(), /preslednico/);

    await openRoom(7, 'startTask8Game');
    const cat = page.locator('.ml-training-card[data-id="cat1"]');
    const catZone = page.locator('.ml-dropzone[data-class="cat"]');
    const dogZone = page.locator('.ml-dropzone[data-class="dog"]');
    await cat.click();
    assert.equal(await cat.getAttribute('aria-pressed'), 'true');
    await check('08-ai-selected-example');
    await dogZone.click();
    await page.clock.runFor(1090);
    assert.equal(await page.locator('#mlTrainCount').textContent(), '0 / 8');
    assert.equal(await cat.getAttribute('aria-pressed'), 'false');
    await cat.click();
    await catZone.click();
    await page.clock.runFor(1090);
    assert.equal(await page.locator('#mlTrainCount').textContent(), '1 / 8');
    await page.locator('.ml-training-card[data-id="dog1"]').dragTo(dogZone);
    await page.clock.runFor(1090);
    assert.equal(await page.locator('#mlTrainCount').textContent(), '2 / 8');
    await page.locator('.ml-training-card[data-id="cat2"]').click();
    await click('backHub8');
    await openRoom(7, 'startTask8Game');
    assert.equal(await page.locator('.ml-training-card[aria-pressed="true"]').count(), 0);
    await catZone.click();
    await page.clock.runFor(1090);
    assert.equal(await page.locator('#mlTrainCount').textContent(), '0 / 8');
  });
}

test('mission standings follow the selected list and highlight only the exact saved time', async () => {
  const date = '2026-12-10';
  const directory = process.env.RAVI_PHASE34_SCREENSHOTS;
  if (directory) await mkdir(directory, { recursive: true });

  await page.route('**/inforavi/api/leaderboard?*', (route) => {
    const all = new URL(route.request().url()).searchParams.get('scope') === 'all';
    return route.fulfill({ json: {
      date, top: all
        ? [{ nickname: 'NEO', total_ms: 10000 }, { nickname: 'RAVI', total_ms: 70000 }]
        : [{ nickname: 'RAVI', total_ms: 72000 }, { nickname: 'TINA', total_ms: 80000 }]
    } });
  });
  await page.route('**/inforavi/api/leaderboard', (route) => route.fulfill({ json: {
    date, rank: 29, top: [
      { nickname: 'RAVI', total_ms: 72000, is_current: true },
      { nickname: 'TINA', total_ms: 80000 },
    ]
  } }));
  await page.evaluate(() => {
    completed = 8;
    updateProgress();
    showScreen('screenResult');
    roomTiming.elapsed.fill(9000);
    renderFinalTimingSummary();
  });
  await page.locator('#leaderboardNickname').fill('ravi');
  await page.locator('#finalNextBtn').click();
  const rank = page.locator('#leaderboardOwnRank');
  assert.equal(await rank.textContent(), 'DANES · 1. mesto');
  assert.match(await page.locator('.leaderboard-row.current').textContent(), /RAVI.*TVOJ ČAS/s);
  if (directory) await page.screenshot({ path: resolve(directory, '07-leaderboard-danes.png'), animations: 'disabled' });

  await page.locator('#leaderboardAllBtn').click();
  await page.locator('.leaderboard-name').getByText('NEO').waitFor();
  assert.equal(await rank.textContent(), 'VSI ČASI · Prikazan je boljši čas tega vzdevka.');
  assert.equal(await page.locator('.leaderboard-row.current').count(), 0);
  assert.equal(await page.locator('#leaderboardOwnTime').textContent(), '01:12.0');
  if (directory) await page.screenshot({ path: resolve(directory, '08-leaderboard-vsi-casi.png'), animations: 'disabled' });

  await page.unroute('**/inforavi/api/leaderboard?*');
  await page.route('**/inforavi/api/leaderboard?*', (route) => {
    const all = new URL(route.request().url()).searchParams.get('scope') === 'all';
    return route.fulfill({ json: {
      date, top: all
        ? [{ nickname: 'ANA', total_ms: 8000 }, { nickname: 'RAVI', total_ms: 72000 }]
        : Array.from({ length: 10 }, (_, index) => ({ nickname: `TEKMOVALEC${index}`, total_ms: 50000 + index }))
    } });
  });
  await page.locator('#leaderboardTodayBtn').click();
  await page.locator('.leaderboard-name').getByText('TEKMOVALEC0').waitFor();
  assert.equal(await rank.textContent(), 'DANES · Tvoj čas ni med prikazanimi rezultati.');
  assert.equal(await page.locator('.leaderboard-row.current').count(), 0);
  await page.locator('#leaderboardAllBtn').click();
  await page.locator('.leaderboard-name').getByText('ANA').waitFor();
  assert.equal(await rank.textContent(), 'VSI ČASI · 2. mesto');
  assert.match(await page.locator('.leaderboard-row.current').textContent(), /RAVI.*TVOJ ČAS/s);
  await page.locator('#newMissionBtn').click();
  assert.equal(await rank.textContent(), '');
  assert.equal(await page.evaluate(() => mission.savedResult), undefined);
});

test('finishing without sharing takes precedence over an entered nickname', async () => {
  const writes = [];
  await page.route('**/inforavi/api/**', (route) => {
    writes.push(route.request().method());
    return route.fulfill({ json: {} });
  });
  await page.evaluate(() => {
    roomTiming.elapsed.fill(9000);
    showScreen('screenResult');
  });
  await page.locator('#leaderboardNickname').fill('NEO');
  await page.locator('#certificateEmail').fill('ravi@example.test');
  await page.locator('#finishWithoutScoreBtn').press('Enter');
  assert.equal(await activeScreen(), 'screenIntro');
  assert.deepEqual(writes, []);
  assert.equal(await page.locator('#leaderboardNickname').inputValue(), '');
  assert.equal(await page.locator('#certificateEmail').inputValue(), '');
  assert.equal(await page.evaluate(() => getTotalElapsedMs()), 0);
});

for (const [width, height] of [[1199, 650], [1366, 768], [1920, 1080]]) {
  test(`education and completion fit ${width}×${height}`, { timeout: 60000 }, async () => {
    await page.setViewportSize({ width, height });
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
    const directory = width === 1366 && process.env.RAVI_PHASE34_SCREENSHOTS;
    if (directory) await mkdir(directory, { recursive: true });
    async function check(name, selector) {
      const result = await page.locator(selector).evaluate((element) => {
        const { top, bottom, left, right } = element.getBoundingClientRect();
        return element.getClientRects().length > 0 && top >= 0 && left >= 0 &&
          bottom <= innerHeight && right <= innerWidth &&
          document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth;
      });
      assert.ok(result, name);
      if (directory) await page.screenshot({ path: resolve(directory, `${name}.png`), animations: 'disabled' });
    }

    await openRoom(2, 'startTask3Game');
    await page.locator('.html-tag[data-tag="nav"]').click();
    await page.locator('.zone-nav').click();
    const code = page.locator('#task3Feedback code');
    assert.equal(await code.textContent(), '<nav><a href="/">Domov</a></nav>');
    assert.equal(await code.locator('a').count(), 0);
    await check('01-web-html', '#task3Feedback code');

    await openRoom(5, 'startTask6Game');
    for (const index of [0, 2, 4]) {
      await page.evaluate((index) => {
        activeSecurityMessages[0] = securityMessages[index];
        renderSecurityMessage();
      }, index);
      await page.locator('#securitySafeBtn').click();
      assert.match(await page.locator('#securityReason').textContent(), /gesla|ni dokaz varnosti/);
      await check(`02-security-${index}`, '#securityReason');
      await page.clock.runFor(2550);
      await click('resetTask6');
      await click('startTask6Game');
    }

    await page.evaluate(() => showStoryRoom(6));
    assert.match(await page.locator('#screenStory').textContent(), /C#.*trk.*kontrolno točko/s);
    await check('03-runner-csharp', '#enterStoryRoom');

    await page.evaluate(() => openModule(7));
    assert.match(await page.locator('#task8StartOverlay').textContent(), /Odstotki so ponazoritev/);
    await check('04-ai-simulation', '#startTask8Game');
    await click('startTask8Game');
    await page.evaluate(() => {
      updateMLStage(3);
      setMLPhase('mlFinalPhase');
      document.getElementById('mlDatasetStatus').textContent = '8 / 8';
      document.getElementById('mlModelStatus').textContent = 'IMPROVED';
      document.getElementById('mlAccuracyStatus').textContent = '97 %';
      runMLFinalRetest();
    });
    await page.clock.runFor(1400);
    assert.match(await page.locator('.ml-final-insight').textContent(), /velike, majhne, svetle in temne/);
    await check('04-ai-representative-data', '.ml-final-insight');

    await page.evaluate(() => {
      completed = 8;
      updateProgress();
      roomTiming.elapsed.fill(9000);
      startFinalSequence();
    });
    await page.clock.runFor(2700);
    assert.match(await page.locator('.final-lead').textContent(), /osem laboratorijev.*Srednji šoli Ravne/s);
    await check('05-mission-complete', '#finalResultsBtn');
    await click('finalResultsBtn');
    await check('06-results', '#finishWithoutScoreBtn');
    assert.equal(await page.locator('#finalNextBtn').isDisabled(), true);
  });
}
