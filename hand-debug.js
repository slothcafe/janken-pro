import { FINGER_NAMES, HAND_ANALYSIS_VERSION, handPercentages } from './hand.js';

const HAND_NAMES = { goo: 'グー', choki: 'チョキ', paa: 'パー' };
const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [13, 17], [17, 18], [18, 19], [19, 20],
];

function addRows(tableBody, names, columns) {
  return Object.fromEntries(Object.entries(names).map(([key, name]) => {
    const row = tableBody.insertRow();
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = name;
    row.append(heading);
    for (let i = 0; i < columns; i++) row.insertCell();
    return [key, row];
  }));
}

function setCells(row, values) {
  for (const [i, value] of values.entries()) {
    const cell = row.cells[i + 1];
    if (cell.textContent !== value) cell.textContent = value;
  }
}

function drawSkeleton(context, landmarks, view) {
  const { width, height } = context.canvas;
  context.clearRect(0, 0, width, height);
  if (!landmarks) return;

  const points = landmarks.map(point => {
    const x = (point?.x * view.sourceWidth - view.left) * view.scale;
    const y = (point?.y * view.sourceHeight - view.top) * view.scale;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x: view.mirrored ? width - x : x, y };
  });

  context.strokeStyle = '#40f6ff';
  context.lineWidth = 3;
  context.beginPath();
  for (const [from, to] of CONNECTIONS) {
    const a = points[from];
    const b = points[to];
    if (!a || !b) continue;
    context.moveTo(a.x, a.y);
    context.lineTo(b.x, b.y);
  }
  context.stroke();

  context.fillStyle = '#fff';
  context.strokeStyle = '#142c31';
  context.lineWidth = 1.5;
  for (const point of points) {
    if (!point) continue;
    context.beginPath();
    context.arc(point.x, point.y, 4, 0, 2 * Math.PI);
    context.fill();
    context.stroke();
  }
}

export function createHandDebug() {
  const panel = document.getElementById('hand-debug');
  const preview = document.getElementById('canvas');
  const overlay = document.getElementById('hand-debug-overlay');
  overlay.width = preview.width;
  overlay.height = preview.height;
  const context = overlay.getContext('2d');
  const source = document.getElementById('hand-debug-source');
  const download = document.getElementById('hand-debug-download');
  const fingerRows = addRows(document.getElementById('hand-debug-fingers'), FINGER_NAMES, 6);
  const scoreRows = addRows(document.getElementById('hand-debug-scores'), HAND_NAMES, 2);
  const format = (value, digits = 2) => value?.toFixed(digits) ?? '—';
  let currentFrame;

  function renderDetails() {
    const pose = currentFrame?.pose;
    const label = pose ? (pose.coordinateSystem === 'world' ? 'World Landmarks' : 'Image Landmarks')
      : '判定できる手を検出していません';
    if (source.textContent !== label) source.textContent = label;

    for (const [name, row] of Object.entries(fingerRows)) {
      const finger = pose?.fingers[name];
      setCells(row, [format(finger?.angles.mcp, 1), format(finger?.angles.pip ?? finger?.angles.ip, 1),
        format(finger?.angles.dip, 1), format(finger?.straightness), format(finger?.palmDistance), format(finger?.extension)]);
    }
    const percentages = pose && handPercentages(pose.scores);
    for (const [hand, row] of Object.entries(scoreRows)) {
      setCells(row, [format(pose?.similarities[hand], 4), pose ? `${percentages[hand]}%` : '—']);
    }
  }

  panel.addEventListener('toggle', () => {
    if (panel.open) renderDetails();
  });
  download.addEventListener('click', () => {
    if (!currentFrame) return;
    const { frame, pose } = currentFrame;
    const json = {
      version: HAND_ANALYSIS_VERSION,
      imageSize: frame.imageSize,
      imageLandmarks: frame.imageLandmarks ?? null,
      worldLandmarks: frame.worldLandmarks ?? null,
      coordinateSystem: pose?.coordinateSystem ?? null,
      fingers: pose?.fingers ?? null,
      similarities: pose?.similarities ?? null,
      scores: pose?.scores ?? null,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `janken-hand-${Date.now()}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
  });

  return {
    update(frame, pose, view) {
      currentFrame = frame.imageLandmarks?.length || frame.worldLandmarks?.length ? { frame, pose } : null;
      panel.hidden = false;
      overlay.hidden = false;
      download.disabled = !currentFrame;
      drawSkeleton(context, frame.imageLandmarks, view);
      if (panel.open) renderDetails();
    },
    clear() {
      currentFrame = null;
      panel.hidden = true;
      overlay.hidden = true;
      download.disabled = true;
      context.clearRect(0, 0, overlay.width, overlay.height);
      if (panel.open) renderDetails();
    },
  };
}
