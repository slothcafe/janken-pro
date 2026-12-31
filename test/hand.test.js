import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeHandPose, describeHandPose, getScores, handPercentages } from '../hand.js';
import { gesture, imageSize, mcpBent, paper, partlyBent, rock, scissors, toImageLandmarks } from './fixtures/hand-landmarks.js';

const fingers = ['index', 'middle', 'ring', 'pinky'];

function analyzeWorld(worldLandmarks) {
  const pose = analyzeHandPose({ worldLandmarks });
  assert.equal(pose?.coordinateSystem, 'world');
  const values = Object.values(pose.scores);
  assert.ok(values.every(value => Number.isFinite(value) && value >= 0 && value <= 1));
  assert.equal(values.reduce((sum, value) => sum + value, 0), 1);
  return pose;
}

function assertClose(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} differs from ${expected}`);
}

function comparePoses(actual, expected) {
  for (const hand of Object.keys(expected.scores)) assertClose(actual.scores[hand], expected.scores[hand]);
  for (const [name, features] of Object.entries(expected.fingers)) {
    const actualFeatures = actual.fingers[name];
    for (const joint of Object.keys(features.angles)) assertClose(actualFeatures.angles[joint], features.angles[joint]);
    for (const key of ['straightness', 'palmDistance', 'extension']) assertClose(actualFeatures[key], features[key]);
  }
}

test('clear rock, scissors and paper strongly match their own gestures', () => {
  for (const [name, points, extended] of [['goo', rock, []], ['choki', scissors, [0, 1]], ['paa', paper, [0, 1, 2, 3]]]) {
    const pose = analyzeWorld(points);
    assert.ok(pose.scores[name] > .85, JSON.stringify(pose.scores));
    for (const [index, finger] of fingers.entries()) {
      const { extension } = pose.fingers[finger];
      assert.ok(extended.includes(index) ? extension >= .85 : extension <= .20, `${finger} in ${name}: ${extension}`);
    }
    assert.equal(Object.values(handPercentages(pose.scores)).reduce((sum, value) => sum + value, 0), 100);
  }
});

test('one long finger leans toward scissors but trails a clear two-finger pose', () => {
  const conventional = analyzeWorld(scissors).scores.choki;
  for (const [first, finger] of fingers.entries()) {
    const one = analyzeWorld(gesture([first])).scores;
    assert.ok(one.choki > .55 && one.choki < .65, finger);
    assert.ok(one.goo > .30 && conventional - one.choki > .20, finger);
    for (let second = first + 1; second < fingers.length; second++) {
      const two = analyzeWorld(gesture([first, second])).scores;
      assert.ok(two.choki > .85, `${finger}, ${fingers[second]}`);
    }
  }
});

test('evenly bent fingers give mixed ratios without favoring scissors', () => {
  const { fingers: features, scores } = analyzeWorld(partlyBent);
  for (const name of fingers) assert.ok(features[name].extension > .30 && features[name].extension < .70);
  assert.ok(scores.goo > .20 && scores.paa > .20);
  assert.ok(scores.choki < Math.min(scores.goo, scores.paa));
});

test('nearly straight phalanges with flexed MCP joints do not look like paper', () => {
  const { fingers: features, scores } = analyzeWorld(mcpBent);
  for (const name of fingers) {
    const { angles, straightness, extension } = features[name];
    assert.ok(angles.mcp < 145 && angles.pip > 165 && angles.dip > 165, name);
    assert.ok(straightness > .97 && extension < .65, name);
  }
  assert.ok(scores.paa < .40 && scores.paa < scores.goo);
});

function withThumb(points, source) {
  return points.map((point, i) => i >= 1 && i <= 4 ? source[i] : point);
}

test('three long fingers favor scissors with a tucked thumb and paper with an open thumb', () => {
  for (const folded of fingers.keys()) {
    const points = gesture([0, 1, 2, 3].filter(i => i !== folded));
    const tucked = analyzeWorld(points).scores;
    assert.ok(tucked.choki >= .60 && tucked.choki <= .80 && tucked.paa >= .20);
    assert.ok(tucked.goo < .05);
    const open = analyzeWorld(withThumb(points, paper)).scores;
    assert.ok(open.paa > .65 && open.choki > .15);
  }
});

test('a partly folded pinky still distinguishes three fingers from four', () => {
  const points = gesture([0, 1, 2]).map((point, i) => i >= 17 ? partlyBent[i] : point);
  const pose = analyzeWorld(points);
  assert.ok(pose.fingers.pinky.extension > .40 && pose.fingers.pinky.extension < .50);
  assert.ok(pose.scores.choki >= .60 && pose.scores.choki <= .80);
  comparePoses(analyzeHandPose({ imageLandmarks: toImageLandmarks(points), imageSize }), pose);
});

test('an open thumb helps form a pair and adds paper weight to more open hands', () => {
  const thumbOnly = analyzeWorld(withThumb(rock, paper));
  assert.ok(thumbOnly.scores.goo > .50 && thumbOnly.scores.goo < .60);
  assert.ok(thumbOnly.scores.choki > .40 && thumbOnly.scores.paa < .05);
  const pair = analyzeWorld(withThumb(gesture([0]), paper));
  assert.ok(pair.scores.choki > .80);
  const three = analyzeWorld(withThumb(scissors, paper));
  assert.ok(three.scores.choki > .60 && three.scores.paa > .15);
  const four = analyzeWorld(withThumb(paper, rock));
  assert.ok(four.scores.paa > .70 && four.scores.choki > .10);
});

test('a degenerate thumb bone falls back to a tucked thumb', () => {
  const baseline = analyzeWorld(rock);
  const collapsedThumb = analyzeWorld(rock.with(3, rock[2]));
  assert.equal(collapsedThumb.fingers.thumb, null);
  assert.deepEqual(collapsedThumb.scores, baseline.scores);
});

const cos = Math.cos(1.1);
const sin = Math.sin(1.1);
const rotateX = ({ x, y, z }) => ({ x, y: y * cos - z * sin, z: y * sin + z * cos });
const rotateY = ({ x, y, z }) => ({ x: x * cos + z * sin, y, z: -x * sin + z * cos });
const rotateZ = ({ x, y, z }) => ({ x: x * cos - y * sin, y: x * sin + y * cos, z });

test('3D rotations, translation, resizing and reflection preserve shape and scores', () => {
  const transforms = [rotateX, rotateY, rotateZ,
    ({ x, y, z }) => ({ x: x + 12, y: y - 8, z: z + .21 }),
    ({ x, y, z }) => ({ x: x * 3.7, y: y * 3.7, z: z * 3.7 }),
    ({ x, y, z }) => ({ x: x * .013, y: y * .013, z: z * .013 }),
    ({ x, y, z }) => ({ x: -x, y, z }),
  ];
  for (const points of [rock, scissors, paper, partlyBent, mcpBent, gesture([0, 1, 2]), gesture([2, 3]), gesture([3])]) {
    const expected = analyzeWorld(points);
    for (const transform of transforms) comparePoses(analyzeWorld(points.map(transform)), expected);
  }
});

test('image fallback corrects Y using the input aspect ratio and keeps Z on the X scale', () => {
  const rotated = mcpBent.map(rotateX).map(rotateY).map(rotateZ);
  const expected = analyzeWorld(rotated);
  for (const size of [imageSize, { width: 1920, height: 1080 }, { width: 720, height: 1280 }, { width: 640, height: 640 }]) {
    const imageLandmarks = toImageLandmarks(rotated, size);
    const actual = analyzeHandPose({ imageLandmarks, imageSize: size });
    assert.equal(actual?.coordinateSystem, 'image');
    comparePoses(actual, expected);
    assert.deepEqual(getScores(imageLandmarks, { imageSize: size }), actual.scores);
  }
  const square = toImageLandmarks(paper, { width: 1, height: 1 });
  assert.ok(getScores(square).paa > .85);
});

test('a usable world pose is preferred and drives the bend descriptions', () => {
  const imageLandmarks = toImageLandmarks(paper);
  const pose = analyzeHandPose({ imageLandmarks, worldLandmarks: mcpBent, imageSize });
  assert.equal(pose.coordinateSystem, 'world');
  comparePoses(pose, analyzeWorld(mcpBent));
  const description = describeHandPose(imageLandmarks, pose.fingers);
  assert.match(description, /人差し指は曲げている/);
  assert.match(description, /指の高さは、中指 → 薬指 → 人差し指 → 小指 → 親指 の順です。/);
  assert.match(description, /手は上向きです。.*palm facing.*Index finger pointing.*Thumb pointing/);
});

test('missing coordinates, non-finite coordinates and degenerate geometry fall back or return null', () => {
  const sparse = paper.slice();
  delete sparse[3];
  const invalidSets = [
    undefined, null, paper.slice(0, 20), sparse, paper.with(3, null), paper.with(7, { x: 1, y: 2 }),
    paper.with(6, { ...paper[6], x: '0' }), paper.with(6, { ...paper[6], y: NaN }),
    paper.with(7, { ...paper[7], z: Infinity }), paper.with(8, { ...paper[8], x: Number.MAX_VALUE }),
    Array(21).fill(paper[0]), paper.with(6, paper[5]), paper.with(7, paper[6]), paper.with(8, paper[7]),
    paper.map(({ y }) => ({ x: 0, y, z: 0 })),
  ];
  const imageLandmarks = toImageLandmarks(scissors);
  const expected = analyzeHandPose({ imageLandmarks, imageSize });
  for (const invalid of invalidSets) {
    const fallback = analyzeHandPose({ imageLandmarks, worldLandmarks: invalid, imageSize });
    assert.equal(fallback?.coordinateSystem, 'image');
    assert.deepEqual(fallback, expected);
    assert.equal(analyzeHandPose({ imageLandmarks: invalid, worldLandmarks: invalid, imageSize }), null);
  }
  for (const invalidSize of [null, {}, { width: 0, height: 480 }, { width: 640, height: Infinity }]) {
    assert.equal(analyzeHandPose({ imageLandmarks, imageSize: invalidSize }), null);
  }
});
