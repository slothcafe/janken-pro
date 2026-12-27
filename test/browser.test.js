import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

let localWorker;
let stateDirectory;
let origin;
let browser;

before(async () => {
  const wrangler = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
  stateDirectory = await mkdtemp(join(tmpdir(), 'junken-browser-'));
  localWorker = spawn(process.execPath, [
    wrangler, 'dev', '--local', '--ip', '127.0.0.1', '--port', '0', '--inspector-port', '0',
    '--var', 'AI_ENABLED:false',
    '--persist-to', stateDirectory, '--show-interactive-dev-session=false',
  ], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  origin = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`Local Wrangler did not start.\n${output}`)), 20_000);
    const onOutput = chunk => {
      output += chunk.toString();
      const ready = output.match(/Ready on (http:\/\/127\.0\.0\.1:\d+)/);
      if (ready) {
        clearTimeout(timer);
        resolve(ready[1]);
      }
    };
    localWorker.stdout.on('data', onOutput);
    localWorker.stderr.on('data', onOutput);
    localWorker.once('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    localWorker.once('exit', () => {
      clearTimeout(timer);
      reject(new Error(`Local Wrangler stopped.\n${output}`));
    });
  });
  browser = await chromium.launch({
    // Use full Chromium for the test that plays a native MediaStream.
    channel: process.env.JUNKEN_CHROME_CHANNEL ?? 'chromium',
    args: ['--use-fake-device-for-media-stream'],
  });
});

after(async () => {
  await browser?.close();
  if (localWorker?.pid && localWorker.exitCode === null && localWorker.signalCode === null) {
    const exited = once(localWorker, 'exit');
    localWorker.kill();
    await exited;
  }
  if (stateDirectory) await rm(stateDirectory, { recursive: true, force: true });
});

function handLandmarks(fingerHeights) {
  const landmarks = [{ x: 0.5, y: 0.9, z: 0 }];
  for (const x of [0.25, 0.36, 0.48, 0.6, 0.72]) {
    for (const y of fingerHeights) landmarks.push({ x, y, z: 0 });
  }
  return landmarks;
}
const extendedHand = handLandmarks([0.72, 0.63, 0.54, 0.45]);
const foldedHand = handLandmarks([0.72, 0.63, 0.68, 0.7]);
const impression = (score, { label = '不屈の鉄拳', criterion = '力強さ', comment = '固く結ばれた拳に意志が宿る。' } = {}) => ({
  poeticLabel: label, impressionCriterion: criterion, impressionScore: score, impressionComment: comment,
});
const markup = '<b data-ai-probe>月影の鉄拳</b>';
const cameraPrivacyText = 'カメラ映像は端末内で処理され、外部には送信されません。AI評価には手の特徴を表すテキストのみを使用します。対戦の総合コメントには勝敗結果と印象評価のテキストも使用します。';
// The four colors make horizontal and vertical flips distinguishable.
const framePixels = [[255, 0, 0, 255], [0, 0, 255, 255], [0, 255, 0, 255], [255, 255, 0, 255]];
const mirroredFramePixels = [framePixels[1], framePixels[0], framePixels[3], framePixels[2]];
const mobile = { width: 320, height: 568 };

async function openGame(t, mode, answer, {
  shortTimeout = false,
  viewport = mobile,
  randomValues = [0],
  startErrors = [],
  reducedMotion = 'no-preference',
  nativeCamera = false,
} = {}) {
  const isMobile = viewport.width < 500;
  const context = await browser.newContext({
    viewport, isMobile, hasTouch: isMobile, reducedMotion,
    permissions: nativeCamera ? ['camera'] : [],
  });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(5_000);
  const requests = [];
  await page.route('https://**/*', route => route.abort());
  await page.route('**/api/llm', async route => {
    const payload = route.request().postDataJSON();
    requests.push(payload);
    await answer(route, requests.length, payload);
  });
  await page.addInitScript(({ shortTimeout, framePixels, randomValues, startErrors, nativeCamera, extendedHand }) => {
    let randomIndex = 0;
    Math.random = () => randomValues[Math.min(randomIndex++, randomValues.length - 1)];

    if (shortTimeout) {
      const nativeSetTimeout = window.setTimeout.bind(window);
      window.setTimeout = (callback, delay, ...args) => nativeSetTimeout(callback, delay === 18_000 ? 50 : delay, ...args);
    }

    let selectedLandmarks = extendedHand;
    let resolveFrame;
    window.Hands = class {
      setOptions() {}
      onResults(callback) { this.callback = callback; }
      async send({ image: input }) {
        try {
          window.testMediaPipeUsesVideo = input === document.getElementById('video');
          if (nativeCamera) {
            this.callback({ image: input, multiHandLandmarks: [extendedHand] });
            return;
          }
          if (window.testDetectionFailure) throw new Error('mock detection failure');
          const image = document.createElement('canvas');
          const context = image.getContext('2d');
          if (window.testWideFrame) {
            image.width = 800;
            image.height = 450;
            context.fillStyle = '#000';
            context.fillRect(0, 0, 800, 450);
            context.fillStyle = '#f00';
            context.fillRect(0, 0, 100, 450);
            context.fillRect(700, 0, 100, 450);
            context.fillStyle = '#fff';
            context.fillRect(325, 150, 150, 150);
          } else {
            image.width = 2;
            image.height = 2;
            context.putImageData(new ImageData(Uint8ClampedArray.from(framePixels.flat()), 2, 2), 0, 0);
          }
          this.callback({ image, multiHandLandmarks: selectedLandmarks === null ? [] : [selectedLandmarks] });
        } finally {
          resolveFrame?.();
          resolveFrame = undefined;
        }
      }
    };

    if (nativeCamera) return;
    navigator.mediaDevices.getUserMedia = async ({ video: constraints, audio }) => {
      const start = (window.testCameraStartCount ?? 0) + 1;
      window.testCameraStartCount = start;
      if (window.testHoldCameraStart) {
        await new Promise(resolve => { window.testReleaseCameraStart = resolve; });
      }
      const error = startErrors.shift();
      if (error) throw new DOMException('mock camera error', error);
      const video = document.getElementById('video');
      const facingMode = window.testCameraFacingMode;
      window.testRequestedFacingMode = constraints.facingMode;
      window.testAudioRequested = audio;
      let time = 0;
      Object.defineProperties(video, {
        srcObject: { configurable: true, writable: true, value: null },
        readyState: { configurable: true, get: () => time ? 2 : 0 },
        currentTime: { configurable: true, get: () => time },
      });
      video.play = async () => {
        if (window.testPlaybackFailure) throw new DOMException('mock playback error', 'NotSupportedError');
        window.testCameraActive = true;
      };
      video.pause = () => {};
      const track = new EventTarget();
      track.getSettings = () => ({ facingMode });
      track.stop = () => {
        window.testCameraActive = false;
        (window.testStoppedCameraStarts ??= []).push(start);
      };
      window.sendTestHand = landmarks => {
        selectedLandmarks = landmarks;
        time++;
        return new Promise(resolve => { resolveFrame = resolve; });
      };
      return { getTracks: () => [track], getVideoTracks: () => [track] };
    };
  }, { shortTimeout, framePixels, randomValues, startErrors, nativeCamera, extendedHand });

  const title = await page.goto(origin);
  assert.equal(title.status(), 200);
  assert.match(title.headers()['permissions-policy'], /camera=\(self\), microphone=\(\)/);
  assert.match(title.headers()['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(title.headers()['x-content-type-options'], 'nosniff');
  assert.equal(await page.getByText('カメラ映像は端末内で処理され', { exact: false }).count(), 0);
  assert.ok(await page.getByText('その手が、すべてを語る。').isVisible());
  assert.ok(await page.getByText('Sloth Cafe').isVisible());
  assert.equal(await page.getByRole('link', { name: 'Sloth Cafe' }).count(), 0);
  await assertLayout(page, '.title-shell');
  await page.getByRole('link', { name: mode === 'single' ? 'ひとりで遊ぶ' : '対戦モード' }).click();
  await page.waitForURL(url => url.searchParams.get('mode') === mode);
  await page.locator('#stage').waitFor();
  return { page, requests, action: page.locator('#stage-action') };
}

async function sendHand(page, landmarks = extendedHand) {
  await page.waitForFunction(() => window.testCameraActive);
  await page.evaluate(points => window.sendTestHand(points), landmarks);
}

async function rapidClicks(button) {
  await button.evaluate(element => {
    for (let i = 0; i < 5; i++) element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

async function waitForPhase(page, phase) {
  await page.locator(`#stage[data-phase="${phase}"]`).waitFor();
}

async function freezeClock(page) {
  const time = Date.now();
  await page.clock.install({ time });
  await page.clock.pauseAt(time + 1_000);
}

async function startReveal(page, action) {
  await freezeClock(page);
  await rapidClicks(action);
  await page.locator('#match-reveal[data-phase="chant"]').waitFor();
}

async function assertCameraPrivacyNote(page, button) {
  const note = page.getByText(cameraPrivacyText, { exact: true });
  assert.equal(await note.count(), 1);
  assert.ok(await note.isVisible());
  assert.equal(await button.evaluate(element => element.nextElementSibling.id), 'camera-privacy-note');
  assert.equal(await button.getAttribute('aria-describedby'), 'camera-privacy-note');
  const bounds = await note.boundingBox();
  const buttonBounds = await button.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width);
  assert.ok(bounds.y >= buttonBounds.y + buttonBounds.height);
}

async function readCameraPreview(page) {
  return page.locator('#canvas').evaluate(canvas => {
    const { width, height } = canvas;
    const context = canvas.getContext('2d');
    const pixels = [height / 8, height * 7 / 8].flatMap(y =>
      [width / 8, width * 7 / 8].map(x => Array.from(context.getImageData(x, y, 1, 1).data)));
    return {
      pixels,
      image: canvas.toDataURL('image/png'),
      transformRestored: context.getTransform().isIdentity,
      cssTransform: getComputedStyle(canvas).transform,
    };
  });
}

async function readRpsPercentages(container) {
  return container.locator('[data-ratio]').allTextContents();
}

async function captureVersusHands(page, firstHand = extendedHand, secondHand = extendedHand) {
  const action = page.locator('#stage-action');
  for (const [player, landmarks] of [[1, firstHand], [2, secondHand]]) {
    await page.getByRole('heading', { name: `プレイヤー${player}の撮影` }).waitFor();
    await waitForPhase(page, 'prepare');
    await action.click();
    await sendHand(page, landmarks);
    await rapidClicks(action);
  }
  await waitForPhase(page, 'ready');
}

function assertHandPayload(payload, criterionId) {
  assert.deepEqual(Object.keys(payload).sort(), criterionId ? ['criterionId', 'handShape'] : ['handShape']);
  assert.equal(payload.criterionId, criterionId);
  assert.match(payload.handShape, /^この手は、/);
  assert.ok(payload.handShape.length <= 500);
}

async function assertScoreBar(bar, expected) {
  const widths = await bar.evaluate(element => [...element.children].map(child => ({
    style: child.style.width,
    actual: child.getBoundingClientRect().width / element.getBoundingClientRect().width * 100,
  })));
  for (const [index, score] of expected.entries()) {
    assert.equal(Number.parseFloat(widths[index].style), score);
    assert.ok(Math.abs(widths[index].actual - score) < .05);
  }
}

async function assertRevealScore(page, expected) {
  const texts = await page.locator('#reveal-evaluation strong').allTextContents();
  const scores = texts.map(Number);
  assert.equal(scores[0] + scores[1], 100);
  if (expected) assert.deepEqual(texts, expected.map(score => score.toFixed(1)));
  await assertScoreBar(page.locator('#reveal-score-track'), scores);
  return scores;
}

async function assertTotal(page, expected) {
  const texts = await Promise.all([1, 2].map(player => page.locator(`#p${player}-total`).textContent()));
  assert.deepEqual(texts, expected.map(score => score.toFixed(1)));
  await assertScoreBar(page.locator('#match-result .score-track'), expected);
  const [p1, p2] = expected;
  const outcome = p1 === p2 ? '引き分け' : `プレイヤー${p1 > p2 ? 1 : 2}の勝利`;
  assert.equal(await page.locator('#match-result-title').textContent(), outcome);
}

async function assertLayout(page, selector = '#game', expectedWidth) {
  const layout = await page.locator(selector).evaluate(element => ({
    width: element.getBoundingClientRect().width,
    available: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  assert.ok(layout.scroll <= layout.available, `Horizontal overflow: ${layout.scroll} > ${layout.available}`);
  if (expectedWidth !== undefined) assert.equal(layout.width, expectedWidth);
  return layout.width;
}

test('the built site serves security headers and the Worker owns API paths', async () => {
  const unknown = await fetch(`${origin}/api/unknown`);
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).code, 'NOT_FOUND');
  const invalidMethod = await fetch(`${origin}/api/llm`, { method: 'OPTIONS' });
  assert.equal(invalidMethod.status, 405);
  assert.equal(invalidMethod.headers.get('allow'), 'POST');
  assert.equal(invalidMethod.headers.get('cache-control'), 'no-store');
  assert.equal(invalidMethod.headers.get('access-control-allow-origin'), null);
  assert.equal((await fetch(`${origin}/.DS_Store`)).status, 404);
});

test('the title has keyboard and touch access to the collapsed rules and app information', async t => {
  const page = await browser.newPage({ viewport: mobile, isMobile: true, hasTouch: true });
  t.after(() => page.close());
  await page.route('https://**/*', route => route.abort());
  await page.goto(origin);
  const summary = page.getByText('遊び方', { exact: true });
  const details = page.locator('.how-to');
  const rules = details.locator('p');
  await page.keyboard.press('Tab');
  assert.equal(await page.locator(':focus').getAttribute('aria-labelledby'), 'single-mode-label');
  await page.keyboard.press('Tab');
  assert.equal(await page.locator(':focus').getAttribute('aria-labelledby'), 'versus-mode-label');
  await page.keyboard.press('Tab');
  assert.ok(await summary.evaluate(element => element === document.activeElement));
  assert.equal(await rules.first().isVisible(), false);
  await page.keyboard.press('Enter');
  assert.ok(await details.evaluate(element => element.open));
  assert.ok(await rules.first().isVisible());
  assert.deepEqual(await rules.allTextContents(), [
    '手の形からグー・チョキ・パーらしさを判定し、さらに、その手が放つ印象を鑑定します。',
    '勝敗を決めるのは、手の形だけではありません。',
    'じゃんけんで劣勢でも、印象次第で勝負は覆ります。',
  ]);
  await assertLayout(page, '.title-shell');
  await page.keyboard.press('Space');
  assert.equal(await rules.first().isVisible(), false);
  await summary.tap();
  assert.ok(await rules.first().isVisible());
  await summary.tap();
  assert.equal(await rules.first().isVisible(), false);

  const footer = page.locator('.title-footer');
  const about = footer.locator('summary');
  const copy = footer.locator('.title-disclosure-copy');
  await summary.focus();
  await page.keyboard.press('Tab');
  assert.ok(await about.evaluate(element => element === document.activeElement));
  assert.equal(await copy.isVisible(), false);
  await page.keyboard.press('Enter');
  assert.ok(await copy.isVisible());
  assert.match(await copy.textContent(), /Cloudflare Workers AI/);
  assert.ok(await footer.getByText('制作：Sloth Cafe', { exact: true }).isVisible());
  await assertLayout(page, '.title-footer');
  await about.tap();
  assert.equal(await copy.isVisible(), false);
});

test('both built pages expose share metadata and the published icons and OGP image are served', async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route('https://**/*', route => route.abort());
  const title = 'じゃんけんPro | その手が、すべてを語る。';
  const description = 'ただのじゃんけんでは終わらない。手の形と、その手が放つ印象で勝負する。ひとりでも、二人でも楽しめる新感覚じゃんけんゲーム。';
  const publicUrl = 'https://janken.slothcafe.net/';
  for (const path of ['/', '/main.html?mode=versus']) {
    await page.goto(`${origin}${path}`);
    assert.equal(await page.title(), title);
    if (path === '/') {
      assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), publicUrl);
    }
    for (const [selector, value] of [
      ['name="description"', description],
      ['property="og:title"', title],
      ['property="og:description"', description],
      ['property="og:type"', 'website'],
      ['property="og:url"', publicUrl],
      ['property="og:image"', `${publicUrl}ogp.png`],
      ['property="og:image:width"', '1200'],
      ['property="og:image:height"', '630'],
      ['name="twitter:card"', 'summary_large_image'],
    ]) {
      assert.equal(await page.locator(`meta[${selector}]`).getAttribute('content'), value);
    }
    assert.match(await page.locator('meta[property="og:image:alt"]').getAttribute('content'), /グー・チョキ/);
    assert.equal(await page.locator('link[rel="icon"]').getAttribute('href'), '/favicon.ico');
    assert.equal(await page.locator('link[rel="apple-touch-icon"]').getAttribute('href'), '/apple-touch-icon.png');
  }
  for (const [path, width, height] of [['ogp.png', 1200, 630], ['apple-touch-icon.png', 180, 180]]) {
    const response = await fetch(`${origin}/${path}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    const png = Buffer.from(await response.arrayBuffer());
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height]);
  }
  const response = await fetch(`${origin}/favicon.ico`);
  assert.equal(response.status, 200);
  const icon = Buffer.from(await response.arrayBuffer());
  assert.equal(icon.readUInt16LE(4), 2);
  assert.deepEqual([icon[6], icon[7], icon[22], icon[23]], [16, 16, 32, 32]);
});

test('single play submits once, shows the actual captured image and renders AI text literally', async t => {
  const { page, requests, action } = await openGame(t, 'single', (route, number) => {
    return number === 1
      ? route.fulfill({ json: impression(87, { label: markup }) })
      : route.fulfill({ status: 429, json: { code: 'AI_QUOTA_EXCEEDED', error: markup } });
  });
  assert.ok(await action.isDisabled());
  await assertCameraPrivacyNote(page, action);
  await sendHand(page);
  const preview = await readCameraPreview(page);
  assert.deepEqual(preview.pixels, mirroredFramePixels);
  const liveRatios = await readRpsPercentages(page.locator('#live-ratios'));
  assert.ok((await action.boundingBox()).y + (await action.boundingBox()).height <= mobile.height);
  await rapidClicks(action);
  const replay = page.locator('#solo-replay');
  await replay.waitFor();
  const solo = page.locator('#solo-result');
  assert.equal(await solo.locator('img').getAttribute('src'), preview.image);
  assert.equal(await solo.locator('.hand-name').textContent(), markup);
  assert.equal(await solo.locator('.impression-criterion').textContent(), '力強さ');
  assert.equal(await solo.locator('.impression-score').textContent(), '87 / 100');
  const [heading, card, comment] = await Promise.all([
    solo.getByRole('heading', { name: '鑑定結果' }).boundingBox(),
    solo.locator('.hand-card').boundingBox(),
    solo.locator('.comment').boundingBox(),
  ]);
  assert.ok(heading.y < card.y && card.y + card.height <= comment.y);
  assert.equal(card.width, comment.width);
  await assertLayout(page);
  assert.equal(await page.locator('[data-ai-probe]').count(), 0);
  assert.ok(!(await page.getByText(cameraPrivacyText, { exact: true }).isVisible()));
  assert.equal(requests.length, 1);
  assertHandPayload(requests[0]);

  await replay.click();
  assert.equal(await page.locator('#solo-hand img').count(), 0);
  assert.ok(await action.isDisabled());
  await assertCameraPrivacyNote(page, action);
  await rapidClicks(action);
  assert.equal(requests.length, 1);
  await sendHand(page);
  await rapidClicks(action);
  await replay.waitFor();
  assert.equal(requests.length, 2);
  assert.match(await solo.textContent(), /AI解析なし/);
  assert.match(await solo.textContent(), /本日のAI解析の利用上限/);
  assert.ok(!(await solo.textContent()).includes(markup));
  assert.deepEqual(await readRpsPercentages(solo), liveRatios);
});

test('single play clears stale ratios and accepts only complete, usable hands', async t => {
  const { page, requests, action } = await openGame(t, 'single', route => route.fulfill({ json: impression(87) }));
  const live = page.locator('#live-ratios');
  assert.ok(await action.isDisabled());

  await sendHand(page, foldedHand);
  assert.deepEqual(await readRpsPercentages(live), ['59%', '1%', '40%']);

  // The straight index finger produces a cosine slightly below -1 before clamping.
  const straightHand = extendedHand
    .with(5, { x: 0.4375, y: 0.875, z: 0 })
    .with(6, { x: 0.375, y: 0.5, z: 0 })
    .with(8, { x: 0.3125, y: 0.125, z: 0 });
  await sendHand(page, straightHand);
  assert.ok(await action.isEnabled());

  const invalidHands = [
    ['no hand', null],
    ['too few points', extendedHand.slice(0, 20)],
    ['missing point', extendedHand.with(7, undefined)],
    ['missing coordinate', extendedHand.with(7, { x: 0.5, y: 0.5 })],
    ['NaN coordinate', extendedHand.with(5, { ...extendedHand[5], x: NaN })],
    ['infinite coordinate', extendedHand.with(7, { ...extendedHand[7], z: Infinity })],
    ['all points coincide', Array(21).fill(extendedHand[0])],
    ['thumb angle has a zero-length vector', extendedHand.with(2, extendedHand[1])],
    ['angle calculation overflows', extendedHand.with(8, { ...extendedHand[8], x: Number.MAX_VALUE })],
    ['ratio calculation overflows', extendedHand.with(0, { ...extendedHand[0], x: Number.MAX_VALUE })],
  ];
  for (const [reason, landmarks] of invalidHands) {
    await sendHand(page);
    assert.ok(await action.isEnabled(), reason);
    assert.deepEqual(await readRpsPercentages(live), ['11%', '18%', '72%'], reason);
    await sendHand(page, landmarks);
    assert.ok(await action.isDisabled(), reason);
    assert.deepEqual(await readRpsPercentages(live), ['—', '—', '—'], reason);
    assert.match(await page.locator('#stage-status').textContent(), landmarks ? /手を認識できません/ : /手の検出待ち/, reason);
    await rapidClicks(action);
    assert.equal(requests.length, 0, reason);
  }

  await sendHand(page, foldedHand);
  assert.deepEqual(await readRpsPercentages(live), ['59%', '1%', '40%']);
  await action.click();
  await page.locator('#solo-replay').waitFor();
  assert.equal(requests.length, 1);
  assertHandPayload(requests[0]);
});

test('a solo API timeout leaves the ratios and replay available', async t => {
  const release = Promise.withResolvers();
  t.after(release.resolve);
  const { page, requests, action } = await openGame(t, 'single', async route => {
    await release.promise;
    await route.abort().catch(() => {});
  }, { shortTimeout: true });
  await sendHand(page);
  await action.click();
  await page.locator('#solo-replay').waitFor();
  assert.equal(requests.length, 1);
  assert.match(await page.locator('#solo-ai-status').textContent(), /待ち時間を超えました/);
  assert.ok(await page.locator('#solo-hand .hand-ratios').isVisible());
});

test('versus play displays a comeback before receiving the battle comment and sends the outcome once', async t => {
  const pending = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.after(release.resolve);
  const { page, requests, action } = await openGame(t, 'versus', async (route, number, payload) => {
    if (payload.requestType === 'battleComment') {
      pending.resolve();
      await release.promise;
      return route.fulfill({ json: { battleComment: markup, winner: 2 } });
    }
    return route.fulfill({ json: impression(number === 1 ? 99 : 1) });
  });
  await captureVersusHands(page, foldedHand, extendedHand);
  await startReveal(page, action);
  assert.equal(await page.locator('#reveal-title').textContent(), 'じゃんけん…');
  await rapidClicks(action);
  assert.ok(await action.isDisabled());
  await page.clock.runFor(940);
  assert.equal(await page.locator('#reveal-title').textContent(), 'じゃんけん評価');
  await assertRevealScore(page, [50, 50]);
  await page.clock.runFor(600);
  await assertRevealScore(page, [32.9, 67.1]);
  assert.equal(await page.locator('#reveal-impressions').isVisible(), false);
  await page.clock.runFor(320);
  assert.equal(await page.locator('#reveal-title').textContent(), '印象評価を反映');
  assert.deepEqual(await page.locator('#reveal-impressions .player-one, #reveal-impressions .player-two').allTextContents(), ['99点', '1点']);
  const [beforeCrossing] = await assertRevealScore(page);
  assert.ok(beforeCrossing > 32.9 && beforeCrossing < 50);
  assert.equal(await page.locator('#reveal-score-track[data-crossed]').count(), 0);
  await page.clock.runFor(500);
  const [afterCrossing] = await assertRevealScore(page);
  assert.ok(afterCrossing > 50 && afterCrossing < 56);
  assert.equal(await page.locator('#reveal-score-track[data-crossed]').count(), 1);
  assert.equal(await page.locator('#reveal-comeback').isVisible(), false);
  await page.clock.runFor(300);
  await assertRevealScore(page, [56, 44]);
  assert.equal(await page.locator('#reveal-title').textContent(), 'プレイヤー1の勝利');
  assert.ok(await page.locator('#reveal-comeback').isVisible());
  assert.equal(requests.length, 2);
  await page.clock.runFor(450);
  await pending.promise;

  await assertTotal(page, [56, 44]);
  assert.ok(await page.locator('#comeback').isVisible());
  assert.equal(await page.locator('#match-reveal img').count(), 0);
  assert.deepEqual(await page.locator('.impression-criterion').allTextContents(), ['力強さ', '力強さ']);
  assert.equal(await page.locator('#p1-rps').textContent(), '32.9');
  assert.equal(await page.locator('#p2-ai').textContent(), '1点');
  assert.equal(await page.locator('#score-weights').textContent(), 'じゃんけん65%・AI35%');
  assert.equal(await page.locator('#battle-comment').textContent(), '総合コメントを生成中…');
  assert.ok(await page.locator('#match-replay').isVisible());
  assert.equal(requests.length, 3);
  requests.slice(0, 2).forEach(payload => assertHandPayload(payload, 'power'));
  assert.deepEqual(Object.keys(requests[2]).sort(), ['matchOutcome', 'p1Comment', 'p1Label', 'p2Comment', 'p2Label', 'requestType']);
  assert.equal(requests[2].matchOutcome, 'プレイヤー1の逆転勝利');

  release.resolve();
  await page.getByText(markup, { exact: true }).waitFor();
  assert.equal(await page.locator('[data-ai-probe]').count(), 0);
  await assertTotal(page, [56, 44]);
});

test('a 16:9 source is center-cropped to 4:3 without stretching', async t => {
  const { page } = await openGame(t, 'single', route => route.fulfill({ json: impression(90) }));
  await page.evaluate(() => { window.testWideFrame = true; });
  await sendHand(page);
  const canvas = page.locator('#canvas');
  const pixels = await canvas.evaluate(element => {
    const context = element.getContext('2d');
    const color = (x, y) => [...context.getImageData(x, y, 1, 1).data];
    return [color(3, 240), color(636, 240), color(320, 240), color(245, 240), color(320, 165), color(224, 240)];
  });
  const black = [0, 0, 0, 255];
  const white = [255, 255, 255, 255];
  assert.deepEqual(pixels, [black, black, white, white, white, black]);
  const bounds = await canvas.boundingBox();
  assert.ok(Math.abs(bounds.width / bounds.height - 4 / 3) < .001);
});

test('the browser camera API plays a real MediaStream and releases its tracks after capture', async t => {
  const { page, action } = await openGame(t, 'single', route => route.fulfill({ json: impression(90) }), {
    nativeCamera: true,
  });
  await waitForPhase(page, 'capture');
  const stream = await page.locator('#video').evaluateHandle(video => video.srcObject);
  assert.deepEqual(await stream.evaluate(value => [value.getVideoTracks().length, value.getAudioTracks().length]), [1, 0]);
  await action.click();
  await page.locator('#solo-result').waitFor();
  assert.equal(await page.locator('#video').evaluate(video => video.srcObject), null);
  assert.equal(await stream.evaluate(value => value.getVideoTracks()[0].readyState), 'ended');
});

test('versus keeps captures private through the handoff and reveals both unchanged photos on pon', async t => {
  const { page, requests, action } = await openGame(t, 'versus', route => route.fulfill({
    status: 503, json: { code: 'AI_UNAVAILABLE' },
  }));
  const capturedImages = [];

  for (const [player, facingMode, expectedPixels] of [
    [1, 'user', mirroredFramePixels],
    [2, 'environment', framePixels],
  ]) {
    await waitForPhase(page, 'prepare');
    await assertCameraPrivacyNote(page, action);
    assert.ok(!(await page.evaluate(() => window.testCameraActive)));
    assert.equal(await page.locator('#match-reveal img, #player-comparison img').count(), 0);
    assert.deepEqual(await page.locator('#canvas').evaluate(canvas =>
      [...canvas.getContext('2d').getImageData(320, 240, 1, 1).data]), [0, 0, 0, 0]);
    await page.evaluate(mode => { window.testCameraFacingMode = mode; }, facingMode);
    await action.click();
    assert.ok(await action.isDisabled());
    assert.equal(await page.evaluate(() => window.testRequestedFacingMode), 'user');
    assert.equal(await page.evaluate(() => window.testAudioRequested), false);

    await sendHand(page);
    assert.ok(await action.isEnabled());
    assert.equal(await page.locator('#match-reveal img, #player-comparison img').count(), 0);
    assert.equal(await page.locator('#live-ratios').isVisible(), false);
    for (const invalidHand of [null, extendedHand.with(6, extendedHand[5])]) {
      await sendHand(page, invalidHand);
      assert.ok(await action.isDisabled());
      await rapidClicks(action);
      assert.equal(requests.length, player - 1);
      await sendHand(page);
      assert.ok(await action.isEnabled());
    }

    await assertCameraPrivacyNote(page, action);
    const preview = await readCameraPreview(page);
    assert.deepEqual(preview.pixels, expectedPixels);
    assert.equal(preview.transformRestored, true);
    assert.equal(preview.cssTransform, 'none');
    assert.equal(await page.evaluate(() => window.testMediaPipeUsesVideo), true);
    capturedImages.push(preview.image);
    await action.click();
  }

  await waitForPhase(page, 'ready');
  const note = page.getByText(cameraPrivacyText, { exact: true });
  assert.ok(!(await note.isVisible()));
  assert.equal(await page.locator('#match-reveal img, #player-comparison img, #player-comparison .hand-name').count(), 0);
  await startReveal(page, action);
  await page.clock.runFor(430);
  assert.equal(await page.locator('#reveal-title').textContent(), 'じゃんけん…');
  assert.equal(await page.locator('#match-reveal img, #player-comparison img').count(), 0);
  assert.equal(await page.locator('#reveal-evaluation').isVisible(), false);
  await page.clock.runFor(70);
  assert.equal(await page.locator('#reveal-title').textContent(), 'ぽん！');
  assert.equal(await page.locator('#player-comparison img').count(), 0);
  assert.ok(!(await page.locator('#canvas').isVisible()));
  const revealed = await page.locator('#reveal-hands img:visible').evaluateAll(images => images.map(image => ({
    src: image.getAttribute('src'),
    transform: getComputedStyle(image).transform,
    aspectRatio: image.naturalWidth / image.naturalHeight,
    fit: getComputedStyle(image).objectFit,
  })));
  assert.deepEqual(revealed, capturedImages.map(src => ({ src, transform: 'none', aspectRatio: 4 / 3, fit: 'contain' })));

  await page.clock.runFor(1_300);
  assert.ok(await page.locator('#match-reveal[data-phase="winner"]').isVisible());
  assert.ok(!(await page.locator('#reveal-impressions').isVisible()));
  assert.equal(await page.locator('#reveal-title').textContent(), '引き分け');
  assert.ok(!(await page.locator('#reveal-comeback').isVisible()));
  await page.clock.runFor(400);
  await page.locator('#match-result').waitFor();
  const cards = await page.locator('#player-comparison .hand-card').all();
  for (const [index, image] of capturedImages.entries()) {
    const resultImage = cards[index].locator('img');
    assert.equal(await resultImage.getAttribute('src'), image);
    assert.equal(await resultImage.evaluate(element => getComputedStyle(element).transform), 'none');
    assert.deepEqual(await readRpsPercentages(cards[index]), ['11%', '18%', '72%']);
  }
  assert.ok(!(await note.isVisible()));
  assert.equal(requests.length, 2);
  requests.forEach(payload => assertHandPayload(payload, 'power'));
  assert.equal(requests[0].handShape, requests[1].handShape);
});

test('a response with a different criterion is excluded along with the other AI score', async t => {
  const { page, requests, action } = await openGame(t, 'versus', (route, number) => {
    return number === 1
      ? route.fulfill({ json: impression(1, { criterion: '神秘性' }) })
      : route.fulfill({ json: impression(97) });
  });
  await captureVersusHands(page);
  await rapidClicks(action);
  await page.locator('#match-ai-status').waitFor();
  await assertTotal(page, [50, 50]);
  assert.deepEqual(await page.locator('#player-comparison .hand-name').allTextContents(), ['AI解析なし', '不屈の鉄拳']);
  assert.equal(await page.locator('#p2-ai').textContent(), '対象外');
  assert.equal(await page.locator('#score-weights').textContent(), 'じゃんけん100%');
  assert.match(await page.locator('#match-ai-status').textContent(), /AI解析の結果を取得できませんでした。.*手の割合で判定/);
  assert.match(await page.locator('#battle-comment').textContent(), /幕を閉じた/);
  assert.equal(requests.length, 2);
});

test('a match with neither impression has a winner and keeps the magnitude of the RPS advantage', async t => {
  const { page, requests, action } = await openGame(t, 'versus', route =>
    route.fulfill({ status: 429, json: { code: 'RATE_LIMITED' } }));
  await captureVersusHands(page, foldedHand, extendedHand);
  await action.click();
  await page.locator('#match-ai-status').waitFor();
  await assertTotal(page, [32.9, 67.1]);
  assert.match(await page.locator('#match-ai-status').textContent(), /少し時間をおいて/);
  assert.match(await page.locator('#battle-comment').textContent(), /幕を閉じた/);
  assert.equal(requests.length, 2);
});

test('the disabled local Worker leaves a match playable with only the hand ratios', async t => {
  const { page, requests, action } = await openGame(t, 'versus', route => route.continue(), {
    reducedMotion: 'reduce',
  });
  await captureVersusHands(page, foldedHand, extendedHand);
  await action.click();
  await page.locator('#match-ai-status').waitFor();
  assert.match(await page.locator('#match-ai-status').textContent(), /AI解析を利用できません。.*手の割合で判定/);
  assert.equal(await page.locator('#score-weights').textContent(), 'じゃんけん100%');
  assert.equal((await readRpsPercentages(page.locator('#player-comparison'))).length, 6);
  await assertTotal(page, [32.9, 67.1]);
  assert.equal(requests.length, 2);
});

test('a displayed RPS tie produces a normal AI-assisted win and reduced motion skips the reveal', async t => {
  const { page, requests, action } = await openGame(t, 'versus', (route, number, payload) =>
    route.fulfill({ json: payload.requestType === 'battleComment' ? { battleComment: '総合コメント' }
      : impression(number === 1 ? 90 : 60) }), { reducedMotion: 'reduce' });
  const slightlyShorterIndex = extendedHand.with(8, { ...extendedHand[8], y: extendedHand[8].y + .002 });
  await captureVersusHands(page, slightlyShorterIndex, extendedHand);
  await freezeClock(page);
  await rapidClicks(action);

  // Verify the final state without advancing the animation clock.
  await page.locator('#match-result').waitFor();
  await assertTotal(page, [55.2, 44.8]);
  assert.deepEqual(await page.locator('#p1-rps, #p2-rps').allTextContents(), ['50.0', '50.0']);
  assert.equal(await page.locator('#comeback').isVisible(), false);
  assert.equal(await page.locator('#match-reveal').isVisible(), false);
  assert.equal(await page.locator('#match-reveal img').count(), 0);
  assert.ok(await page.locator('#match-result-title:focus').isVisible());
  await page.getByText('総合コメント', { exact: true }).waitFor();
  assert.equal(requests.length, 3);
  assert.equal(requests[2].matchOutcome, 'プレイヤー1の勝利');
});

test('an unavailable photo falls back to a labelled tile while the other hand is revealed normally', async t => {
  const { page, action } = await openGame(t, 'versus', route =>
    route.fulfill({ status: 503, json: { code: 'AI_UNAVAILABLE' } }));
  await page.locator('#canvas').evaluate(canvas => {
    const capture = canvas.toDataURL.bind(canvas);
    canvas.toDataURL = () => {
      canvas.toDataURL = capture;
      return 'data:,';
    };
  });
  await captureVersusHands(page);
  await startReveal(page, action);
  await page.clock.runFor(500);
  assert.equal(await page.locator('#reveal-title').textContent(), 'ぽん！');
  assert.ok(await page.locator('#reveal-photo-1').getByText('撮影画像なし').isVisible());
  assert.ok(await page.getByRole('img', { name: 'プレイヤー2が撮影した手' }).isVisible());
  await page.clock.runFor(1_700);
  await assertTotal(page, [50, 50]);
  assert.ok(await page.locator('#player-comparison .player-one').getByText('撮影画像なし').isVisible());
});

test('replaying aborts the previous comment, clears the old results, and selects a new criterion', async t => {
  const pending = Promise.withResolvers();
  const release = Promise.withResolvers();
  const delivered = Promise.withResolvers();
  t.after(release.resolve);
  const { page, requests, action } = await openGame(t, 'versus', async (route, number, payload) => {
    if (payload.requestType !== 'battleComment') {
      const criterion = payload.criterionId === 'power' ? '力強さ' : '神秘性';
      return route.fulfill({ json: impression(70, { criterion, label: number < 3 ? '前の手の名' : '今の手の名' }) });
    }
    if (number > 3) return route.fulfill({ status: 503, json: { code: 'AI_UNAVAILABLE' } });
    pending.resolve();
    await release.promise;
    await route.fulfill({ json: { battleComment: '前の試合のコメント' } }).catch(() => {});
    delivered.resolve();
  }, { randomValues: [0, .5], reducedMotion: 'reduce' });

  await captureVersusHands(page);
  await rapidClicks(action);
  await pending.promise;
  const cancelled = page.waitForEvent('requestfailed', {
    predicate: request => request.url().endsWith('/api/llm'),
  });
  await page.locator('#match-replay').click();
  await waitForPhase(page, 'prepare');
  await cancelled;
  release.resolve();
  await delivered.promise;
  assert.equal(await page.locator('#player-comparison img').count(), 0);
  for (const id of ['p1-total', 'p2-total', 'p1-rps', 'p2-ai', 'p1-comment', 'battle-comment']) {
    assert.equal(await page.locator(`#${id}`).textContent(), '');
  }

  await captureVersusHands(page);
  await rapidClicks(action);
  await page.getByText(/現在AI解析を利用できません/).waitFor();
  assert.match(await page.locator('#battle-comment').textContent(), /幕を閉じた/);
  assert.equal(await page.getByText('前の手の名').count(), 0);
  assert.deepEqual(await page.locator('.impression-criterion').allTextContents(), ['神秘性', '神秘性']);
  assert.equal(requests.length, 6);
  for (const [index, criterion] of [[0, 'power'], [1, 'power'], [3, 'mystery'], [4, 'mystery']]) {
    assertHandPayload(requests[index], criterion);
  }
});

test('camera permission, startup, and recognition errors can be retried', async t => {
  const { page, requests, action } = await openGame(t, 'versus', route => route.fulfill({ json: impression(70) }), {
    startErrors: ['NotAllowedError', 'NotReadableError'],
  });
  await rapidClicks(action);
  await page.getByText(/カメラの使用が許可されていません/).waitFor();
  await assertCameraPrivacyNote(page, action);
  await action.click();
  await page.getByText(/カメラを起動できませんでした/).waitFor();
  await page.evaluate(() => { window.testPlaybackFailure = true; });
  await action.click();
  await page.getByText(/カメラを起動できませんでした/).waitFor();
  await page.evaluate(() => { window.testPlaybackFailure = false; });
  await action.click();
  await page.evaluate(() => { window.testDetectionFailure = true; });
  await sendHand(page);
  await page.getByText(/手の認識を開始できませんでした/).waitFor();
  await page.evaluate(() => { window.testDetectionFailure = false; });
  await action.click();
  await sendHand(page);
  assert.ok(await action.isEnabled());
  assert.equal(requests.length, 0);
  await page.locator('header').getByRole('link', { name: 'タイトルに戻る', exact: true }).click();
  await page.getByRole('link', { name: 'ひとりで遊ぶ' }).waitFor();
});

test('a late camera permission response releases the old stream before restarting the match', async t => {
  const { page, requests, action } = await openGame(t, 'versus', route => route.fulfill({ json: impression(70) }));
  await page.evaluate(() => { window.testHoldCameraStart = true; });
  await action.click();
  await page.waitForFunction(() => typeof window.testReleaseCameraStart === 'function');
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    window.testHoldCameraStart = false;
  });
  await waitForPhase(page, 'prepare');
  await action.click();
  assert.equal(await page.evaluate(() => window.testCameraStartCount), 1);
  await page.evaluate(() => window.testReleaseCameraStart());
  await sendHand(page);
  assert.ok(await action.isEnabled());
  assert.deepEqual(await page.evaluate(() => [window.testCameraStartCount, window.testStoppedCameraStarts]), [2, [1]]);
  assert.equal(requests.length, 0);
});

test('returning to the title during hand analysis cancels the old round', async t => {
  const pending = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.after(release.resolve);
  const { page, requests, action } = await openGame(t, 'single', async (route, number) => {
    if (number === 1) {
      pending.resolve();
      await release.promise;
    }
    await route.fulfill({ json: impression(60, { label: number === 1 ? '前のラベル' : '新しいラベル' }) }).catch(() => {});
  });
  await sendHand(page);
  await action.click();
  await pending.promise;
  await page.locator('header').getByRole('link', { name: 'タイトルに戻る', exact: true }).click();
  const solo = page.getByRole('link', { name: 'ひとりで遊ぶ' });
  await solo.waitFor();
  release.resolve();
  await solo.click();
  await sendHand(page);
  await action.click();
  await page.getByText('新しいラベル').waitFor();
  assert.equal(await page.getByText('前のラベル').count(), 0);
  assert.equal(requests.length, 2);
});

test('leaving during score motion cancels the reveal and clears captures before another round', async t => {
  const { page, requests, action } = await openGame(t, 'versus', route => route.fulfill({ json: impression(73) }));
  await captureVersusHands(page, foldedHand, extendedHand);
  await startReveal(page, action);
  await page.clock.runFor(1_850);
  assert.ok(await page.locator('#match-reveal[data-phase="impression"]').isVisible());
  assert.equal(await page.locator('#match-reveal img').count(), 2);

  // Exercise the same lifecycle used when a browser restores a page from its back-forward cache.
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  await page.clock.runFor(3_000);
  await waitForPhase(page, 'prepare');
  assert.equal(await page.locator('#match-reveal img, #player-comparison img').count(), 0);
  assert.equal(await page.locator('#reveal-p1-score').textContent(), '');
  assert.equal(await page.locator('#reveal-score-track[data-crossed]').count(), 0);
  assert.equal(await page.locator('#match-result').isVisible(), false);
  assert.equal(requests.length, 2);

  await page.clock.resume();
  await captureVersusHands(page);
  await action.click();
  await page.locator('#match-reveal').waitFor();
  await page.locator('header').getByRole('link', { name: 'タイトルに戻る', exact: true }).click();
  const versus = page.getByRole('link', { name: '対戦モード' });
  await versus.waitFor();
  await versus.click();
  await waitForPhase(page, 'prepare');
  assert.equal(await page.locator('#match-reveal img, #player-comparison img').count(), 0);
  assert.equal(requests.length, 4);
});

for (const viewport of [mobile, { width: 375, height: 667 }, { width: 390, height: 844 },
  { width: 430, height: 932 }, { width: 1280, height: 800 }]) {
  test(`all versus phases keep their width at ${viewport.width}px, including long result text`, async t => {
    const evaluations = [Promise.withResolvers(), Promise.withResolvers()];
    t.after(() => evaluations.forEach(evaluation => evaluation.resolve()));
    const { page, action } = await openGame(t, 'versus', async (route, number, payload) => {
      if (payload.requestType === 'battleComment') return route.fulfill({ json: { battleComment: '総評'.repeat(70) } });
      await evaluations[number - 1].promise;
      return route.fulfill({ json: impression(85, {
        label: number === 1 ? '深淵を歩む月影の守護者'.repeat(3).slice(0, 32) : '刃',
        comment: number === 1 ? 'a'.repeat(120) : '月が光る。',
      }) });
    }, { viewport });

    const width = await assertLayout(page);
    const activeStep = page.locator('#match-steps [aria-current="step"]');
    for (const [index, evaluation] of evaluations.entries()) {
      assert.equal(await activeStep.textContent(), `PLAYER ${index + 1}`);
      await waitForPhase(page, 'prepare');
      await assertLayout(page, '#game', width);
      await action.click();
      await waitForPhase(page, 'camera-starting');
      await sendHand(page);
      await waitForPhase(page, 'capture');
      await assertLayout(page, '#game', width);
      const box = await action.boundingBox();
      assert.ok(box.height >= 44 && box.y + box.height <= viewport.height, 'The capture button fits without scrolling');
      const frame = await page.locator('#canvas').boundingBox();
      assert.ok(Math.abs(frame.width / frame.height - 4 / 3) < .001);
      await action.click();
      await waitForPhase(page, 'analyzing');
      await assertLayout(page, '#game', width);
      assert.equal(await page.locator('#match-reveal img, #player-comparison img').count(), 0);
      evaluation.resolve();
      await waitForPhase(page, index === 0 ? 'prepare' : 'ready');
    }

    assert.equal(await activeStep.textContent(), '結果');
    await assertLayout(page, '#game', width);
    await startReveal(page, action);
    await assertLayout(page, '#game', width);
    for (const [elapsed, phase] of [[500, 'hands'], [600, 'rps'], [800, 'impression'], [750, 'winner']]) {
      await page.clock.runFor(elapsed);
      assert.ok(await page.locator(`#match-reveal[data-phase="${phase}"]`).isVisible());
      await assertLayout(page, '#match-reveal');
      assert.equal(await page.locator('#player-comparison img').count(), 0);
    }

    await page.clock.runFor(500);
    await page.locator('#match-result').waitFor();
    await page.getByText('総評'.repeat(70), { exact: true }).waitFor();
    await assertLayout(page, '#game', width);
    await assertTotal(page, [50, 50]);
    for (const selector of ['.hand-photo', '.hand-ratios', '.impression-metrics']) {
      const [left, right] = await Promise.all((await page.locator('#player-comparison').locator(selector).all()).map(item => item.boundingBox()));
      assert.ok(Math.abs(left.y - right.y) < 1, `The comparison aligns ${selector}`);
      assert.ok(Math.abs(left.width - right.width) < 1);
    }

    const readable = await page.locator('.comment p, .hand-name').evaluateAll(elements => {
      function luminance(color) {
        const channels = color.match(/\d+/g).slice(0, 3).map(channel => {
          const normalized = Number(channel) / 255;
          return normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4;
        });
        return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
      }
      return elements.filter(element => element.getClientRects().length).every(element => {
        const foreground = luminance(getComputedStyle(element).color);
        const background = luminance(getComputedStyle(element.closest('article')).backgroundColor);
        const contrast = (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
        return element.scrollWidth <= element.clientWidth && contrast >= 4.5;
      });
    });
    assert.ok(readable, 'Long text wraps with at least 4.5:1 contrast');
    await page.locator('#match-result').getByRole('link', { name: 'タイトルに戻る' }).click();
    await page.getByRole('link', { name: '対戦モード' }).waitFor();
  });
}
