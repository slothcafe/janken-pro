// Dimensions in centimeters. The MCPs form an arc, and the fingers have
// different bone lengths and directions. Positive flexion curls toward -Z.
const fingers = [
  { base: [-2.55, -4.65, .10], lengths: [2.65, 1.55, 1.14], splay: -13 },
  { base: [-.81, -5.27, .23], lengths: [2.95, 1.80, 1.31], splay: -2 },
  { base: [.95, -5.00, .09], lengths: [2.77, 1.61, 1.25], splay: 9 },
  { base: [2.38, -4.16, -.21], lengths: [2.13, 1.24, .99], splay: 18 },
];
const open = [[5, 8, 4], [7, 6, 3], [6, 9, 6], [9, 11, 6]];
const closed = [[70, 96, 53], [76, 101, 60], [80, 94, 57], [82, 95, 58]];
const radians = degrees => degrees * Math.PI / 180;
const point = ([x, y, z]) => ({ x, y, z });

function handPose(flexions, splays, thumb) {
  const landmarks = [[0, 0, 0], ...thumb].map(point);
  for (const [i, { base, lengths, splay }] of fingers.entries()) {
    let [x, y, z] = base;
    const spread = radians(splays?.[i] ?? splay);
    let flexion = 0;
    landmarks.push({ x, y, z });
    for (const [joint, boneLength] of lengths.entries()) {
      flexion += radians(flexions[i][joint]);
      x += boneLength * Math.sin(spread) * Math.cos(flexion);
      y -= boneLength * Math.cos(spread) * Math.cos(flexion);
      z -= boneLength * Math.sin(flexion);
      landmarks.push({ x, y, z });
    }
  }
  return landmarks;
}

const openThumb = [[-1.86, -1.47, -.61], [-3.15, -2.52, -.79], [-4.63, -3.89, -1.20], [-5.73, -4.91, -1.39]];
const closedThumb = [[-1.80, -1.40, -.72], [-2.66, -2.87, -1.36], [-2.08, -4.45, -2.32], [-.93, -5.15, -2.88]];

export function gesture(extended = []) {
  const flexions = fingers.map((_, index) => extended.includes(index) ? open[index] : closed[index]);
  return handPose(flexions, extended.length === 2 && extended.includes(0) && extended.includes(1)
    ? [-23, 6, 9, 18] : undefined, extended.length === 4 ? openThumb : closedThumb);
}

export const rock = gesture();
export const scissors = gesture([0, 1]);
export const paper = gesture([0, 1, 2, 3]);
export const partlyBent = handPose([
  [47, 57, 34], [49, 60, 32], [49, 57, 37], [48, 61, 37],
], undefined, closedThumb);

// Straight phalanges reach inward from flexed MCPs and bunch the fingertips.
export const mcpBent = handPose([
  [57, 3, 2], [70, 4, 2], [68, 4, 3], [58, 2, 4],
], [59, 29, -28, -57], closedThumb);

export const imageSize = { width: 640, height: 480 };

export function toImageLandmarks(points, { width, height } = imageSize) {
  const scale = .042;
  return points.map(({ x, y, z }) => ({ x: .5 + x * scale, y: .75 + y * scale * width / height, z: z * scale }));
}
