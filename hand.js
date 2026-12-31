export const HAND_ANALYSIS_VERSION = '1.2.0';

export const FINGER_NAMES = {
  thumb: '親指',
  index: '人差し指',
  middle: '中指',
  ring: '薬指',
  pinky: '小指',
};

const FINGER_BASES = { index: 5, middle: 9, ring: 13, pinky: 17 };
const MIN_RELATIVE_LENGTH = 1e-6;
const MAX_RELATIVE_BONE_LENGTH = 4;
const DEGREES = 180 / Math.PI;

// Each range maps a measurement from fully bent (0) to fully extended (1).
const EXTENSION = {
  mcp: { range: [95, 160], weight: .35 },
  pip: { range: [85, 165], weight: .30 },
  dip: { range: [95, 165], weight: .12 },
  straightness: { range: [.50, .98], weight: .15 },
  palmDistance: { range: [.55, 1.30], weight: .08 },
  thumbSpread: [-.20, .40],
  primaryJointWeight: .50,
};

const SIMILARITY = {
  temperature: .17,
  singleFinger: { goo: .48, choki: .78 },
  thumbOnlyChoki: .36,
  chokiContrastRange: [.12, .55],
  threeFingerContrastRange: [.10, .48],
  threeFingerChoki: { tucked: .75, open: .24 },
  minimumTwoFingerWeight: .25,
};

function isPoint(point) {
  return Number.isFinite(point?.x) && Number.isFinite(point?.y) && Number.isFinite(point?.z);
}

function isLandmarkList(points) {
  if (!Array.isArray(points) || points.length !== 21) return false;
  for (const point of points) {
    if (!isPoint(point)) return false;
  }
  return true;
}

function subtract(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function divide({ x, y, z }, divisor) {
  return { x: x / divisor, y: y / divisor, z: z / divisor };
}

function length({ x, y, z }) {
  return Math.hypot(x, y, z);
}

function unit(vector, magnitude = length(vector)) {
  return Number.isFinite(magnitude) && magnitude > MIN_RELATIVE_LENGTH ? divide(vector, magnitude) : null;
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function jointAngle(incoming, outgoing) {
  // The incoming bone points toward the joint. Straight is an interior angle of 180°.
  return Math.atan2(length(cross(incoming, outgoing)), -dot(incoming, outgoing)) * DEGREES;
}

function mapRange(value, [bent, extended]) {
  return Math.max(0, Math.min(1, (value - bent) / (extended - bent)));
}

function getPalmFrame(points) {
  const knuckles = Object.values(FINGER_BASES).map(index => points[index]);
  const acrossPalm = subtract(points[5], points[17]);
  const palmLength = knuckles.reduce((sum, point) => sum + length(point) / knuckles.length, 0);
  const palmSize = (length(acrossPalm) + palmLength) / 2;
  if (!Number.isFinite(palmSize) || palmSize <= 0) return null;

  const normalized = points.map(point => divide(point, palmSize));
  if (!normalized.every(isPoint)) return null;

  const knuckleCenter = Object.values(FINGER_BASES).reduce((center, index) => ({
    x: center.x + normalized[index].x / knuckles.length,
    y: center.y + normalized[index].y / knuckles.length,
    z: center.z + normalized[index].z / knuckles.length,
  }), { x: 0, y: 0, z: 0 });

  const across = unit(divide(acrossPalm, palmSize));
  const normal = across && unit(cross(across, knuckleCenter));
  if (!normal) return null;
  return { points: normalized, across, center: divide(knuckleCenter, 2), normal, forward: cross(normal, across) };
}

function measureFinger(palm, base, tip) {
  const { points, center } = palm;
  const directions = [];
  let boneLength = 0;
  for (let i = base; i < tip; i++) {
    const bone = subtract(points[i + 1], points[i]);
    const boneSize = length(bone);
    // Guard against outlier coordinates in the same palm units at any scale.
    if (boneSize > MAX_RELATIVE_BONE_LENGTH) return null;
    const direction = unit(bone, boneSize);
    if (!direction) return null;
    directions.push(direction);
    boneLength += boneSize;
  }

  const tipDistance = length(subtract(points[tip], points[base]));
  const palmDistance = length(subtract(points[tip], center));
  if (![boneLength, tipDistance, palmDistance].every(Number.isFinite)) return null;
  return { directions, straightness: Math.min(1, tipDistance / boneLength), palmDistance };
}

function fingerExtension({ angles, straightness, palmDistance }) {
  const mcp = mapRange(angles.mcp, EXTENSION.mcp.range);
  const pip = mapRange(angles.pip, EXTENSION.pip.range);
  const dip = mapRange(angles.dip, EXTENSION.dip.range);
  const weighted = mcp * EXTENSION.mcp.weight + pip * EXTENSION.pip.weight + dip * EXTENSION.dip.weight
    + mapRange(straightness, EXTENSION.straightness.range) * EXTENSION.straightness.weight
    + mapRange(palmDistance, EXTENSION.palmDistance.range) * EXTENSION.palmDistance.weight;
  // A straight distal chain can still be folded at the base, and vice versa.
  return weighted * (1 - EXTENSION.primaryJointWeight) + Math.min(mcp, pip) * EXTENSION.primaryJointWeight;
}

function measureLongFinger(palm, base) {
  const measurement = measureFinger(palm, base, base + 3);
  if (!measurement) return null;
  const { directions: [proximal, middle, distal], straightness, palmDistance } = measurement;

  // Measure pitch in the palm's forward/normal plane. Sideways splay and
  // the sign of the palm normal (which flips under reflection) drop out.
  const rise = Math.abs(dot(proximal, palm.normal));
  const advance = dot(proximal, palm.forward);
  if (Math.hypot(rise, advance) <= MIN_RELATIVE_LENGTH) return null;
  const angles = {
    mcp: 180 - Math.atan2(rise, advance) * DEGREES,
    pip: jointAngle(proximal, middle),
    dip: jointAngle(middle, distal),
  };
  const features = { angles, straightness, palmDistance };
  return { ...features, extension: fingerExtension(features) };
}

function measureThumb(palm) {
  const measurement = measureFinger(palm, 2, 4);
  const metacarpal = unit(subtract(palm.points[2], palm.points[1]));
  if (!measurement || !metacarpal) return null;
  const { directions: [proximal, distal], straightness, palmDistance } = measurement;
  const mcp = jointAngle(metacarpal, proximal);
  const ip = jointAngle(proximal, distal);
  // A thumb across the palm can have nearly straight joints. Measure how
  // far its tip reaches past the index knuckle along the palm's width.
  const spread = dot(subtract(palm.points[4], palm.points[5]), palm.across);
  const jointExtension = (mapRange(mcp, EXTENSION.pip.range) + mapRange(ip, EXTENSION.dip.range)) / 2;
  const extension = jointExtension * mapRange(spread, EXTENSION.thumbSpread);
  return { angles: { mcp, ip }, straightness, palmDistance, extension };
}

function getFingerFeatures(landmarks, yScale) {
  if (!isLandmarkList(landmarks)) return null;
  const points = landmarks.map(point => {
    const { x, y, z } = subtract(point, landmarks[0]);
    return { x, y: y * yScale, z };
  });
  const palm = getPalmFrame(points);
  if (!palm) return null;

  const fingers = {};
  for (const [name, base] of Object.entries(FINGER_BASES)) {
    const features = measureLongFinger(palm, base);
    if (!features) return null;
    fingers[name] = features;
  }
  fingers.thumb = measureThumb(palm);
  return fingers;
}

function getImageScale(imageSize = { width: 1, height: 1 }) {
  const { width, height } = imageSize ?? {};
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const scale = height / width;
  return Number.isFinite(scale) && scale > 0 ? scale : null;
}

function selectFeatures(imageLandmarks, worldLandmarks, imageSize) {
  const world = getFingerFeatures(worldLandmarks, 1);
  if (world) return { coordinateSystem: 'world', fingers: world };

  // Image X and Z are in units of image width. Convert Y to the same unit.
  const yScale = getImageScale(imageSize);
  const image = yScale === null ? null : getFingerFeatures(imageLandmarks, yScale);
  return image && { coordinateSystem: 'image', fingers: image };
}

function getSimilarities(fingers) {
  const extensions = Object.keys(FINGER_BASES).map(name => fingers[name].extension).sort((a, b) => b - a);
  const similarity = extendedCount => {
    const error = extensions.reduce((sum, value, i) => sum + (value - Number(i < extendedCount)) ** 2, 0);
    return Math.exp(-error / (extensions.length * SIMILARITY.temperature));
  };
  // With equally weighted fingers, sorting selects the lowest-error assignment
  // for each finger count, including all six possible two-finger combinations.
  const twoFingerContrast = mapRange(extensions[1] - extensions[2], SIMILARITY.chokiContrastRange);
  const oneFingerContrast = mapRange(extensions[0] - extensions[1], SIMILARITY.chokiContrastRange);
  const twoFingers = similarity(2) * (SIMILARITY.minimumTwoFingerWeight + (1 - SIMILARITY.minimumTwoFingerWeight) * twoFingerContrast);
  const oneFinger = similarity(1) * oneFingerContrast;

  // A distinct third finger matches both scissors and paper. Cross-fade
  // from the four-finger model as the last finger curls, even partway.
  const threeContrast = mapRange(extensions[2] - extensions[3], SIMILARITY.threeFingerContrastRange);
  const threeFingers = similarity(3) * threeContrast;
  const fourFingers = similarity(4) * (1 - threeContrast);
  const thumb = fingers.thumb?.extension ?? 0;
  const { tucked, open } = SIMILARITY.threeFingerChoki;
  const chokiShare = tucked + (open - tucked) * thumb;

  // A raised thumb can form a single finger or a pair. With more fingers
  // extended it shifts the balance toward paper instead.
  const fist = similarity(0);
  const thumbOnly = fist * thumb * (1 - extensions[0]);
  // A lone long finger still resembles a fist. Fade that resemblance
  // as the thumb opens to form a pair, without counting the fist twice.
  const singleFingerGoo = oneFinger * SIMILARITY.singleFinger.goo * (1 - thumb);
  const singleFingerChoki = oneFinger * SIMILARITY.singleFinger.choki;
  const tuckedThumb = fourFingers * (1 - thumb) * mapRange(extensions[3], [.55, .95]);
  return {
    goo: Math.max(fist * (1 - .60 * thumb), singleFingerGoo),
    choki: Math.max(twoFingers, singleFingerChoki, SIMILARITY.thumbOnlyChoki * thumbOnly,
      threeFingers * chokiShare, .18 * tuckedThumb),
    paa: fourFingers + threeFingers * (1 - chokiShare) + .28 * twoFingers * twoFingerContrast * thumb,
  };
}

function normalizeScores({ goo, choki, paa }) {
  const total = goo + choki + paa;
  const gooRatio = goo / total;
  const chokiRatio = choki / total;
  return { goo: gooRatio, choki: chokiRatio, paa: 1 - (gooRatio + chokiRatio) };
}

export function analyzeHandPose({ imageLandmarks, worldLandmarks, imageSize }) {
  const features = selectFeatures(imageLandmarks, worldLandmarks, imageSize);
  if (!features) return null;
  const similarities = getSimilarities(features.fingers);
  return { ...features, similarities, scores: normalizeScores(similarities) };
}

export function getScores(landmarks, options) {
  return analyzeHandPose({ ...options, imageLandmarks: landmarks })?.scores ?? null;
}

export function handPercentages(scores) {
  const percentages = {};
  const remainders = [];
  for (const [hand, score] of Object.entries(scores)) {
    const exact = score * 100;
    percentages[hand] = Math.floor(exact);
    remainders.push({ hand, remainder: exact - percentages[hand] });
  }
  const remaining = 100 - Object.values(percentages).reduce((sum, value) => sum + value, 0);
  remainders.sort((a, b) => b.remainder - a.remainder);
  for (const { hand } of remainders.slice(0, remaining)) percentages[hand]++;
  return percentages;
}

function describeHandDirection(landmarks) {
  const { x, y } = subtract(landmarks[9], landmarks[0]);
  const degrees = Math.atan2(y, x) * DEGREES;
  if (degrees > -30 && degrees < 30) return '手は右向きです。';
  if (degrees > 60 && degrees < 120) return '手は下向きです。';
  if (degrees < -60 && degrees > -120) return '手は上向きです。';
  return '手は左向きです。';
}

const CAMERA_AXES = ['z', 'x', 'y'];
const CAMERA_DIRECTIONS = { z: ['towards you', 'away from you'], x: ['right', 'left'], y: ['downwards', 'upwards'] };

function directionLabel(axis, vector) {
  return CAMERA_DIRECTIONS[axis][vector[axis] > 0 ? 0 : 1];
}

function describePalmDirection(palmNormal) {
  const axis = CAMERA_AXES.find(key => Math.abs(palmNormal[key]) > .5);
  if (!axis) return 'The palm orientation is complex.';

  const primary = axis === 'z' && palmNormal.z < 0
    ? 'away from you (back of hand towards you)' : directionLabel(axis, palmNormal);
  const secondaryAxis = CAMERA_AXES.find(key => key !== axis && Math.abs(palmNormal[key]) > .3);
  const secondary = secondaryAxis ? ` and slightly ${directionLabel(secondaryAxis, palmNormal)}` : '';
  return `The palm facing ${primary}${secondary}.`;
}

function describeFingerDirection(name, vector) {
  const axis = CAMERA_AXES.find(key => Math.abs(vector[key]) > .5);
  if (axis) return `${name} pointing ${directionLabel(axis, vector)}.`;
  const { x, y, z } = vector;
  const strongest = Math.abs(x) > Math.abs(y) && Math.abs(x) > Math.abs(z) ? 'x'
    : Math.abs(y) > Math.abs(x) ? 'y' : 'z';
  return `${name} pointing mostly ${directionLabel(strongest, vector)}.`;
}

function describeExtension(features) {
  if (!features) return '曲がり具合が不明';
  if (features.extension >= .85) return 'まっすぐ伸ばしている';
  if (features.extension >= .60) return 'やや曲げている';
  if (features.extension >= .30) return '曲げている';
  return '深く曲げている';
}

export function describeHandPose(landmarks, fingers = analyzeHandPose({ imageLandmarks: landmarks })?.fingers) {
  if (!fingers) throw new TypeError('Hand landmarks are unusable');
  const names = Object.keys(FINGER_NAMES);
  const bend = names.map(name => `${FINGER_NAMES[name]}は${describeExtension(fingers[name])}`);
  const pose = `この手は、${bend.join('、')}。`;
  if (!isLandmarkList(landmarks)) return pose;

  const tips = [4, 8, 12, 16, 20];
  const heightOrder = names
    .map((name, i) => ({ name: FINGER_NAMES[name], y: landmarks[tips[i]].y }))
    .sort((a, b) => a.y - b.y)
    .map(finger => finger.name);
  const heightComment = `指の高さは、${heightOrder.join(' → ')} の順です。`;

  const indexToMiddle = Math.abs(landmarks[8].x - landmarks[12].x);
  const pinkyToMiddle = Math.abs(landmarks[20].x - landmarks[12].x);
  const symmetry = 1 - Math.abs(indexToMiddle - pinkyToMiddle) / (indexToMiddle + pinkyToMiddle + 1e-5);
  const symmetryComment = symmetry < .60 ? '手は非対称に見えます。' : '手は左右対称に近いです。';
  const spread = Math.abs(landmarks[8].x - landmarks[20].x);
  const spreadComment = spread > .3 ? '指が広く開かれています。' : spread < .1 ? '指がすぼめられています。' : '指はやや開いています。';

  // Keep camera-relative observations in image coordinates for the AI description.
  const palmNormal = unit(cross(subtract(landmarks[5], landmarks[0]), subtract(landmarks[17], landmarks[0])));
  const indexDirection = unit(subtract(landmarks[8], landmarks[6]));
  const thumbDirection = unit(subtract(landmarks[4], landmarks[2]));
  return [
    pose + heightComment, symmetryComment, spreadComment, describeHandDirection(landmarks),
    palmNormal ? describePalmDirection(palmNormal) : 'The palm orientation is complex.',
    indexDirection ? describeFingerDirection('Index finger', indexDirection) : 'Index finger direction is unclear.',
    thumbDirection ? describeFingerDirection('Thumb', thumbDirection) : 'Thumb direction is unclear.',
  ].join(' ');
}
