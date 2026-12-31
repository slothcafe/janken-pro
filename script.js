import { analyzeHandPose, describeHandPose, handPercentages } from './hand.js';
import { createHandDebug } from './hand-debug.js';
import { AI_WEIGHT, RPS_WEIGHT, calculateVersusScore } from './scoring.js';
import { AI_TEXT_LIMITS, IMPRESSION_CRITERIA, criterionName, isImpressionScore, selectCriterionId } from './shared/impression.js';

const byId = id => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const isVersus = params.get('mode') === 'versus';
const stage = byId('stage');
const stageTitle = byId('stage-title');
const stageStatus = byId('stage-status');
const stageAction = byId('stage-action');
const frameMessage = byId('frame-message');
const cameraPrivacyNote = byId('camera-privacy-note');
const video = byId('video');
const canvas = byId('canvas');
const canvasCtx = canvas.getContext('2d');
const handDebug = params.get('debug') === '1' ? createHandDebug() : null;
const liveRatios = byId('live-ratios');
const matchSteps = byId('match-steps');
const soloResult = byId('solo-result');
const matchReveal = byId('match-reveal');
const revealTitle = byId('reveal-title');
const revealAnnouncement = byId('reveal-announcement');
const revealPhotos = [byId('reveal-photo-1'), byId('reveal-photo-2')];
const revealScoreTrack = byId('reveal-score-track');
const matchResult = byId('match-result');

const AI_MESSAGES = {
  RATE_LIMITED: 'AIへのリクエストが集中しています。少し時間をおいてから再度お試しください。',
  AI_QUOTA_EXCEEDED: '本日のAI解析の利用上限に達しました。通常のじゃんけん判定は引き続き利用できます。',
  AI_BUSY: '現在AI解析が混み合っています。',
  AI_TIMEOUT: 'AI解析の待ち時間を超えました。',
  AI_INVALID_RESPONSE: 'AI解析の結果を取得できませんでした。',
  AI_UNAVAILABLE: '現在AI解析を利用できません。',
  INVALID_REQUEST: '手の情報をAIで解析できませんでした。',
};
const NO_AI = 'AI解析なし';
const BATTLE_FALLBACK = '互いの手がぶつかり、この一戦は幕を閉じた。';
const CAMERA_ERROR = 'カメラを起動できませんでした。ブラウザの設定と通信環境を確認してください。';
const CAMERA_DENIED = 'カメラの使用が許可されていません。ブラウザの設定を確認してください。';
const DETECTION_ERROR = '手の認識を開始できませんでした。通信環境を確認してください。';
const CLIENT_TIMEOUT_MS = 18_000;
const REVEAL_MS = {
  chant: 460,
  hands: 480,
  rpsMotion: 520,
  rpsHold: 200,
  impressionMotion: 760,
  impressionHold: 140,
  winner: 410,
};

const STAGE_COPY = {
  prepare: { frame: 'カメラ停止中', action: 'カメラを起動' },
  'camera-starting': {
    frame: 'カメラを起動中',
    status: '確認が表示されたらカメラの使用を許可してください。',
    action: '起動中…',
    disabled: true,
  },
  'camera-error': { frame: 'カメラを利用できません', action: 'カメラを再試行' },
  capture: { status: '手の検出待ち', action: 'この手で勝負！', disabled: true },
  analyzing: {
    frame: 'AI解析中',
    status: '手の名前と印象評価を生成しています。',
    action: '解析中…',
    disabled: true,
  },
  ready: {
    title: '対戦準備完了',
    frame: '両者の手を記録しました',
    status: '「対戦する」を押すと、両者の手と結果を公開します。',
    action: '対戦する',
  },
};

let round;
let hands;
let pendingFrame;
let cameraStartup = Promise.resolve();

function initializeRatios(container) {
  container.append(byId('ratios-template').content.cloneNode(true));
}

function updateRatios(container, scores) {
  const percentages = scores && handPercentages(scores);
  for (const value of container.querySelectorAll('[data-ratio]')) {
    const percentage = percentages?.[value.dataset.ratio] ?? null;
    const text = percentage === null ? '—' : `${percentage}%`;
    if (value.textContent !== text) value.textContent = text;
    value.nextElementSibling.value = percentage ?? 0;
  }
}

function showStatus(message, tone = '') {
  if (stageStatus.textContent !== message) stageStatus.textContent = message;
  stageStatus.dataset.tone = tone;
}

function setPhase(phase, { focus = false, error } = {}) {
  round.phase = phase;
  const result = phase === 'result';
  const revealing = phase === 'reveal';
  const finishing = result || revealing || phase === 'ready';
  stage.hidden = result || revealing;
  matchReveal.hidden = !revealing;
  soloResult.hidden = !result || isVersus;
  matchResult.hidden = !result || !isVersus;

  if (isVersus) {
    const step = finishing ? 2 : round.player;
    Array.from(matchSteps.children).forEach((item, index) => {
      if (index === step) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
      item.toggleAttribute('data-complete', index < step);
    });
  }

  if (result || revealing) {
    stageAction.disabled = true;
    window.scrollTo(0, 0);
    const heading = revealing ? revealTitle : byId(isVersus ? 'match-result-title' : 'solo-result-title');
    heading.focus({ preventScroll: true });
    return;
  }

  const copy = STAGE_COPY[phase];
  const visibleCamera = phase === 'capture';
  const title = isVersus ? `プレイヤー${round.player + 1}の撮影` : 'ひとりプレイ';
  stage.dataset.phase = phase;
  stage.classList.toggle('player-one', isVersus && !finishing && round.player === 0);
  stage.classList.toggle('player-two', isVersus && !finishing && round.player === 1);
  stageTitle.textContent = copy.title ?? title;
  canvas.hidden = !visibleCamera;
  byId('camera-guide').hidden = !visibleCamera;
  byId('camera-placeholder').hidden = visibleCamera;
  frameMessage.textContent = copy.frame ?? '';

  const preparation = round.player === 0
    ? 'カメラを起動して手を映してください。'
    : '端末をプレイヤー2に渡してください。';
  showStatus(error ?? copy.status ?? preparation, error ? 'error' : '');
  stageAction.textContent = copy.action;
  stageAction.disabled = Boolean(copy.disabled);
  cameraPrivacyNote.hidden = finishing;
  if (finishing) stageAction.removeAttribute('aria-describedby');
  else stageAction.setAttribute('aria-describedby', cameraPrivacyNote.id);

  if (focus) stageTitle.focus({ preventScroll: true });
}

function clearCameraFrame() {
  canvasCtx.clearRect(0, 0, canvas.width, canvas.height);
  handDebug?.clear();
  updateRatios(liveRatios, null);
}

function stopStream(stream) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

function stopCamera() {
  const attempt = round?.cameraAttempt;
  if (!attempt) return;
  round.cameraAttempt = null;
  cancelAnimationFrame(attempt.animationFrame);
  stopStream(attempt.stream);
  if (attempt.stream) {
    video.pause();
    video.srcObject = null;
  }
}

function resetRound(focus = false) {
  round?.controller.abort();
  stopCamera();
  clearReveal();
  round = {
    controller: new AbortController(),
    player: 0,
    hands: [],
    criterionId: isVersus ? selectCriterionId() : undefined,
    cameraAttempt: null,
    frame: null,
  };
  clearCameraFrame();

  for (const id of [
    'solo-hand', 'solo-comment', 'solo-ai-status', 'player-comparison', 'match-result-title',
    'match-ai-status', 'battle-comment', 'score-weights', 'p1-comment', 'p2-comment',
    'p1-total', 'p2-total', 'p1-rps', 'p2-rps', 'p1-ai', 'p2-ai',
  ]) {
    byId(id).replaceChildren();
  }
  byId('p1-total-bar').style.removeProperty('width');
  byId('p2-total-bar').style.removeProperty('width');
  for (const id of ['solo-ai-status', 'match-ai-status', 'comeback']) byId(id).hidden = true;

  matchSteps.hidden = !isVersus;
  liveRatios.hidden = isVersus;
  if (focus) window.scrollTo(0, 0);
  if (isVersus) setPhase('prepare', { focus });
  else startCamera(focus);
}

function isCurrentCamera(attempt) {
  return attempt != null && attempt === round.cameraAttempt && !round.controller.signal.aborted;
}

function failCamera(error) {
  stopCamera();
  round.frame = null;
  clearCameraFrame();
  setPhase('camera-error', { error });
}

function startCamera(focus = false) {
  const attempt = { animationFrame: 0, lastTime: -1, stream: null };
  round.cameraAttempt = attempt;
  round.frame = null;
  setPhase('camera-starting', { focus });

  // Serialise camera starts in case a previous permission request is still open.
  cameraStartup = cameraStartup.then(async () => {
    if (!isCurrentCamera(attempt)) return;
    hands ??= createHands();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    });
    if (!isCurrentCamera(attempt)) {
      stopStream(stream);
      return;
    }

    attempt.stream = stream;
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (isCurrentCamera(attempt)) failCamera(CAMERA_ERROR);
    }, { once: true });
    video.srcObject = stream;
    await video.play();
    if (isCurrentCamera(attempt)) queueCameraFrame(attempt);
  }).catch(error => {
    if (isCurrentCamera(attempt)) failCamera(error?.name === 'NotAllowedError' ? CAMERA_DENIED : CAMERA_ERROR);
  });
}

function drawCameraFrame(image) {
  const sourceWidth = image?.videoWidth || image?.naturalWidth || image?.width;
  const sourceHeight = image?.videoHeight || image?.naturalHeight || image?.height;
  if (!(sourceWidth > 0 && sourceHeight > 0)) return null;

  const { width, height } = canvas;
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const cropWidth = width / scale;
  const cropHeight = height / scale;
  const left = (sourceWidth - cropWidth) / 2;
  const top = (sourceHeight - cropHeight) / 2;
  const facingMode = video.srcObject?.getVideoTracks()[0]?.getSettings?.().facingMode;
  const mirrored = facingMode !== 'environment';
  canvasCtx.clearRect(0, 0, width, height);
  canvasCtx.save();
  try {
    if (mirrored) {
      canvasCtx.translate(width, 0);
      canvasCtx.scale(-1, 1);
    }
    // Use the same 4:3 crop for the live view and the captured image.
    canvasCtx.drawImage(image, left, top, cropWidth, cropHeight, 0, 0, width, height);
  } finally {
    canvasCtx.restore();
  }
  return { sourceWidth, sourceHeight, scale, left, top, mirrored };
}

function handleCameraResults(results) {
  if (!isCurrentCamera(pendingFrame)) return;
  const view = drawCameraFrame(results.image);
  if (!view) {
    round.frame = null;
    stageAction.disabled = true;
    clearCameraFrame();
    if (round.phase === 'capture') showStatus('手の検出待ち');
    return;
  }

  if (round.phase === 'camera-starting') setPhase('capture');
  const imageLandmarks = results.multiHandLandmarks?.[0];
  const worldLandmarks = results.multiHandWorldLandmarks?.[0];
  const frame = { imageLandmarks, worldLandmarks, imageSize: { width: view.sourceWidth, height: view.sourceHeight } };
  const pose = analyzeHandPose(frame);
  const scores = pose?.scores;
  round.frame = pose ? { imageLandmarks, scores, fingers: pose.fingers } : null;
  handDebug?.update(frame, pose, view);
  stageAction.disabled = !scores;
  if (!isVersus) updateRatios(liveRatios, scores);
  if (scores) showStatus('手を認識しました', 'detected');
  else if (imageLandmarks || worldLandmarks) showStatus('手を認識できません。枠の中央に映してください。', 'error');
  else showStatus('手の検出待ち');
}

function createHands() {
  const detector = new window.Hands({
    locateFile: file => new URL(file, byId('mediapipe-hands').src).href,
  });
  detector.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.7, minTrackingConfidence: 0.7 });
  detector.onResults(handleCameraResults);
  return detector;
}

function queueCameraFrame(attempt) {
  attempt.animationFrame = requestAnimationFrame(async () => {
    if (!isCurrentCamera(attempt)) return;
    if (!pendingFrame && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.currentTime !== attempt.lastTime) {
      attempt.lastTime = video.currentTime;
      pendingFrame = attempt;
      try {
        await hands.send({ image: video });
      } catch {
        if (isCurrentCamera(attempt)) failCamera(DETECTION_ERROR);
      } finally {
        pendingFrame = null;
      }
    }
    if (isCurrentCamera(attempt)) queueCameraFrame(attempt);
  });
}

async function requestLlm(payload, signal) {
  if (signal.aborted) return { errorCode: 'AI_UNAVAILABLE' };
  const controller = new AbortController();
  const abortRequest = () => controller.abort();
  signal.addEventListener('abort', abortRequest, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, CLIENT_TIMEOUT_MS);
  let response;
  try {
    response = await fetch('/api/llm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const result = await response.json();
    if (response.ok) return { result };

    const code = result?.code;
    return { errorCode: Object.hasOwn(AI_MESSAGES, code) ? code : 'AI_UNAVAILABLE' };
  } catch {
    if (timedOut) return { errorCode: 'AI_TIMEOUT' };
    return { errorCode: response?.ok ? 'AI_INVALID_RESPONSE' : 'AI_UNAVAILABLE' };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abortRequest);
  }
}

function validAiText(value, limit) {
  return typeof value === 'string' && Boolean(value.trim()) && [...value].length <= limit;
}

async function analyzeHand({ imageLandmarks, fingers }, signal, criterionId) {
  let handShape;
  try {
    handShape = describeHandPose(imageLandmarks, fingers);
  } catch {
    return { errorCode: 'AI_UNAVAILABLE' };
  }
  const { result, errorCode } = await requestLlm({ handShape, criterionId }, signal);
  if (errorCode) return { errorCode };

  const criterion = result?.impressionCriterion;
  const validCriterion = criterionId ? criterion === criterionName(criterionId)
    : Object.values(IMPRESSION_CRITERIA).includes(criterion);
  if (!validCriterion || !validAiText(result.poeticLabel, AI_TEXT_LIMITS.label) ||
    !validAiText(result.impressionComment, AI_TEXT_LIMITS.impressionComment) || !isImpressionScore(result.impressionScore)) {
    return { errorCode: 'AI_INVALID_RESPONSE' };
  }
  return { impression: result };
}

function handCard(hand, criterion, player) {
  const card = byId('hand-card-template').content.firstElementChild.cloneNode(true);
  const name = card.querySelector('.player-name');
  name.hidden = !player;
  if (player) {
    name.textContent = `PLAYER ${player}`;
    card.classList.add(player === 1 ? 'player-one' : 'player-two');
  }
  const photo = card.querySelector('img');
  photo.alt = player ? `プレイヤー${player}が撮影した手` : '撮影した手';
  if (hand.image) {
    photo.src = hand.image;
    photo.hidden = false;
    photo.nextElementSibling.hidden = true;
  }
  card.querySelector('.hand-name').textContent = hand.impression?.poeticLabel ?? NO_AI;
  card.querySelector('.impression-criterion').textContent = criterion ?? '—';
  card.querySelector('.impression-score strong').textContent = hand.impression?.impressionScore ?? '—';
  card.querySelector('.impression-score span').hidden = !hand.impression;
  const ratios = card.querySelector('.hand-ratios');
  initializeRatios(ratios);
  updateRatios(ratios, hand.scores);
  return card;
}

function showAiStatus(id, message) {
  const status = byId(id);
  status.textContent = message;
  status.hidden = false;
}

function showSoloResult(hand) {
  byId('solo-hand').replaceChildren(handCard(hand, hand.impression?.impressionCriterion));
  byId('solo-comment').textContent = hand.impression?.impressionComment ?? NO_AI;
  if (hand.errorCode) showAiStatus('solo-ai-status', AI_MESSAGES[hand.errorCode]);
  setPhase('result');
}

async function captureHand() {
  const { frame, controller: { signal }, criterionId } = round;
  if (!frame) return;
  const hand = { scores: frame.scores, image: null };
  try {
    const image = canvas.toDataURL('image/png');
    if (image !== 'data:,') hand.image = image;
  } catch {
    // Keep the hand ratios when the browser cannot capture the preview.
  }
  round.hands[round.player] = hand;
  setPhase('analyzing');
  stopCamera();
  round.frame = null;
  clearCameraFrame();

  const analysis = await analyzeHand(frame, signal, criterionId);
  if (signal.aborted) return;
  Object.assign(hand, analysis);
  if (!isVersus) showSoloResult(hand);
  else if (round.player === 0) {
    round.player = 1;
    setPhase('prepare', { focus: true });
  } else {
    setPhase('ready', { focus: true });
  }
}

async function showBattleComment(outcome, impressions, signal) {
  const [p1, p2] = impressions;
  const { result, errorCode } = await requestLlm({
    requestType: 'battleComment',
    matchOutcome: outcome,
    p1Label: p1.poeticLabel,
    p1Comment: p1.impressionComment,
    p2Label: p2.poeticLabel,
    p2Comment: p2.impressionComment,
  }, signal);
  if (signal.aborted) return;

  byId('battle-comment').textContent = validAiText(result?.battleComment, AI_TEXT_LIMITS.battleComment)
    ? result.battleComment
    : `${BATTLE_FALLBACK} ${AI_MESSAGES[errorCode ?? 'AI_INVALID_RESPONSE']}`;
}

function showVersusResult(score, outcome) {
  const { hands, criterionId, controller: { signal } } = round;
  const criterion = criterionName(criterionId);
  const title = byId('match-result-title');
  title.textContent = outcome;
  if (score.comeback) title.setAttribute('aria-describedby', 'comeback');
  else title.removeAttribute('aria-describedby');
  byId('comeback').hidden = !score.comeback;

  for (const [index, hand] of hands.entries()) {
    const prefix = `p${index + 1}`;
    const total = score.total[prefix].toFixed(1);
    byId(`${prefix}-total`).textContent = total;
    byId(`${prefix}-total-bar`).style.width = `${total}%`;
    byId(`${prefix}-rps`).textContent = score.rps[prefix].toFixed(1);
    byId(`${prefix}-ai`).textContent = score.ai ? `${hand.impression.impressionScore}点` : '対象外';
    byId(`${prefix}-comment`).textContent = hand.impression?.impressionComment ?? NO_AI;
    byId('player-comparison').append(handCard(hand, criterion, index + 1));
  }

  const battleComment = byId('battle-comment');
  if (score.ai) {
    byId('score-weights').textContent = `じゃんけん${RPS_WEIGHT * 100}%・AI${AI_WEIGHT * 100}%`;
    battleComment.textContent = '総合コメントを生成中…';
  } else {
    byId('score-weights').textContent = 'じゃんけん100%';
    const codes = hands.map(hand => hand.errorCode).filter(Boolean);
    const code = codes.includes('AI_QUOTA_EXCEEDED') ? 'AI_QUOTA_EXCEEDED' : codes[0] ?? 'AI_INVALID_RESPONSE';
    showAiStatus('match-ai-status', `${AI_MESSAGES[code]} 今回は手の割合で判定しました。`);
    battleComment.textContent = BATTLE_FALLBACK;
  }

  setPhase('result');
  clearReveal();
  if (score.ai) {
    const matchOutcome = score.comeback ? `プレイヤー${score.winner}の逆転勝利` : outcome;
    void showBattleComment(matchOutcome, hands.map(hand => hand.impression), signal);
  }
}

function clearReveal() {
  matchReveal.hidden = true;
  delete matchReveal.dataset.phase;
  revealScoreTrack.removeAttribute('data-crossed');
  for (const id of ['reveal-hands', 'reveal-evaluation', 'reveal-impressions', 'reveal-comeback']) {
    byId(id).hidden = true;
  }
  for (const photo of revealPhotos) {
    photo.querySelector('img')?.remove();
    photo.firstElementChild.hidden = false;
  }
  for (const id of ['reveal-title', 'reveal-announcement', 'reveal-score-label', 'reveal-p1-impression', 'reveal-p2-impression']) {
    byId(id).textContent = '';
  }
  for (const player of [1, 2]) {
    byId(`reveal-p${player}-score`).textContent = '';
    byId(`reveal-p${player}-bar`).style.removeProperty('width');
  }
}

function setRevealPhase(phase, title, announcement = '') {
  matchReveal.dataset.phase = phase;
  revealTitle.textContent = title;
  revealAnnouncement.textContent = announcement;
}

async function loadRevealPhoto(hand, player, signal) {
  if (!hand.image) return null;
  const photo = new Image(canvas.width, canvas.height);
  photo.alt = `プレイヤー${player}が撮影した手`;
  const abort = () => photo.removeAttribute('src');
  signal.addEventListener('abort', abort, { once: true });
  photo.src = hand.image;
  try {
    await photo.decode();
    return photo;
  } catch {
    return null;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

function waitForReveal(duration, signal) {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const finish = completed => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      resolve(completed);
    };
    const abort = () => finish(false);
    const timer = setTimeout(() => finish(true), duration);
    signal.addEventListener('abort', abort, { once: true });
  });
}

function renderRevealScore(p1Tenths) {
  const values = [p1Tenths, 1000 - p1Tenths];
  for (const [index, tenths] of values.entries()) {
    const display = (tenths / 10).toFixed(1);
    byId(`reveal-p${index + 1}-score`).textContent = display;
    byId(`reveal-p${index + 1}-bar`).style.width = `${display}%`;
  }
}

function animateRevealScore(from, to, duration, signal, comeback = false) {
  if (signal.aborted) return Promise.resolve(false);
  const start = Math.round(from * 10);
  const end = Math.round(to * 10);
  const started = performance.now();
  return new Promise(resolve => {
    let frame;
    const abort = () => {
      cancelAnimationFrame(frame);
      resolve(false);
    };
    const update = now => {
      const progress = Math.min(1, (now - started) / duration);
      const eased = progress ** 2 * (3 - 2 * progress);
      const tenths = Math.round(start + (end - start) * eased);
      renderRevealScore(tenths);
      if (comeback && (tenths - 500) * (end - 500) > 0) revealScoreTrack.setAttribute('data-crossed', '');
      if (progress < 1) frame = requestAnimationFrame(update);
      else {
        signal.removeEventListener('abort', abort);
        resolve(true);
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    frame = requestAnimationFrame(update);
  });
}

function describeScore({ p1, p2 }) {
  return `プレイヤー1 ${p1.toFixed(1)}点、プレイヤー2 ${p2.toFixed(1)}点。`;
}

async function revealResult() {
  const { hands, criterionId, controller: { signal } } = round;
  const score = calculateVersusScore(hands[0], hands[1], criterionId);
  const outcome = score.winner ? `プレイヤー${score.winner}の勝利` : '引き分け';
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    showVersusResult(score, outcome);
    return;
  }

  setRevealPhase('chant', 'じゃんけん…');
  setPhase('reveal');
  const photos = [null, null];
  for (const [index, hand] of hands.entries()) {
    // Decode offscreen so both photos can be inserted together without blocking the reveal.
    void loadRevealPhoto(hand, index + 1, signal).then(photo => {
      if (!signal.aborted) photos[index] = photo;
    });
  }
  if (!await waitForReveal(REVEAL_MS.chant, signal)) return;
  setRevealPhase('hands', 'ぽん！', 'ぽん！ 両プレイヤーの手を公開しました。');
  for (const [index, photo] of photos.entries()) {
    if (!photo) continue;
    revealPhotos[index].firstElementChild.hidden = true;
    revealPhotos[index].prepend(photo);
  }
  byId('reveal-hands').hidden = false;
  if (!await waitForReveal(REVEAL_MS.hands, signal)) return;

  setRevealPhase('rps', 'じゃんけん評価', `じゃんけん評価。${describeScore(score.rps)}`);
  renderRevealScore(500);
  byId('reveal-evaluation').hidden = false;
  if (!await animateRevealScore(50, score.rps.p1, REVEAL_MS.rpsMotion, signal)) return;
  if (!await waitForReveal(REVEAL_MS.rpsHold, signal)) return;

  if (score.ai) {
    const [first, second] = hands.map(hand => hand.impression.impressionScore);
    setRevealPhase('impression', '印象評価を反映', `AI印象評価。プレイヤー1 ${first}点、プレイヤー2 ${second}点。`);
    byId('reveal-p1-impression').textContent = `${first}点`;
    byId('reveal-p2-impression').textContent = `${second}点`;
    byId('reveal-impressions').hidden = false;
    byId('reveal-score-label').textContent = '総合スコア';
    if (!await animateRevealScore(score.rps.p1, score.total.p1, REVEAL_MS.impressionMotion, signal, score.comeback)) return;
    if (!await waitForReveal(REVEAL_MS.impressionHold, signal)) return;
  }

  byId('reveal-score-label').textContent = '総合スコア';
  byId('reveal-comeback').hidden = !score.comeback;
  setRevealPhase('winner', outcome, `${score.comeback ? '逆転勝利！ ' : ''}${outcome}。総合スコア。${describeScore(score.total)}`);
  if (await waitForReveal(REVEAL_MS.winner, signal)) showVersusResult(score, outcome);
}

stageAction.addEventListener('click', () => {
  if (stageAction.disabled || round.controller.signal.aborted) return;
  switch (round.phase) {
    case 'prepare':
    case 'camera-error':
      startCamera();
      break;
    case 'capture':
      void captureHand();
      break;
    case 'ready':
      void revealResult();
      break;
  }
});

for (const id of ['solo-replay', 'match-replay']) {
  byId(id).addEventListener('click', () => {
    if (round.phase === 'result' && !round.controller.signal.aborted) resetRound(true);
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initializeRatios(liveRatios);
  resetRound();
});

window.addEventListener('pagehide', () => {
  round?.controller.abort();
  stopCamera();
  if (round) round.frame = null;
  handDebug?.clear();
  clearReveal();
});

window.addEventListener('pageshow', event => {
  if (event.persisted) resetRound();
});
