  function getAngle(a, b, c) {
    const ab = [a.x - b.x, a.y - b.y];
    const cb = [c.x - b.x, c.y - b.y];
    const dot = ab[0]*cb[0] + ab[1]*cb[1];
    const magAB = Math.hypot(...ab);
    const magCB = Math.hypot(...cb);
    const denominator = magAB * magCB;
    if (!Number.isFinite(denominator) || denominator === 0) return null;
    const cosine = dot / denominator;
    if (!Number.isFinite(cosine)) return null;
    return Math.acos(Math.max(-1, Math.min(1, cosine))) * (180 / Math.PI);
  }

function normalizeVector(vec) {
  if (typeof vec.x === 'undefined' || typeof vec.y === 'undefined' || typeof vec.z === 'undefined') {
    console.error("Invalid vector for normalization:", vec);
    return { x: 0, y: 0, z: 0 }; // Or throw an error
  }
  const mag = Math.sqrt(vec.x * vec.x + vec.y * vec.y + vec.z * vec.z);
  if (mag === 0) {
    return { x: 0, y: 0, z: 0 }; // Avoid division by zero
  }
  return {
    x: vec.x / mag,
    y: vec.y / mag,
    z: vec.z / mag,
  };
}

function subtractVectors(v1, v2) {
  return { x: v1.x - v2.x, y: v1.y - v2.y, z: v1.z - v2.z };
}

function crossProduct(v1, v2) {
  return {
    x: v1.y * v2.z - v1.z * v2.y,
    y: v1.z * v2.x - v1.x * v2.z,
    z: v1.x * v2.y - v1.y * v2.x,
  };
}

  function getFingerAngles(landmarks) {
    return {
      thumb: getAngle(landmarks[1], landmarks[2], landmarks[3]),
      index: getAngle(landmarks[5], landmarks[6], landmarks[8]),
      middle: getAngle(landmarks[9], landmarks[10], landmarks[12]),
      ring: getAngle(landmarks[13], landmarks[14], landmarks[16]),
      pinky: getAngle(landmarks[17], landmarks[18], landmarks[20]),
    };
  }

function detectSingleFingerChoki(stretch) {
  const fingers = ["index", "middle", "ring", "pinky"];
  const extended = fingers.filter(f => stretch[f] > 0.75);
  const folded = fingers.filter(f => stretch[f] < 0.3);
  return (extended.length === 1 && folded.length >= 2) ? 1 : 0;
}
function detectChokiPeakStructure(landmarks) {
  // 例: 中指だけが上に飛び出てる形（Y座標が他より上）
  const y = f => landmarks[f].y;
  const mid = y(12), idx = y(8), ring = y(16), pinky = y(20);
  const avgOthers = (idx + ring + pinky) / 3;
  return (avgOthers - mid > 0.05) ? 1 : 0;
}

  function detectTooOpenForChoki(stretch) {
    const values = [stretch.index, stretch.middle, stretch.ring, stretch.pinky];
    const extended = values.filter(v => v > 0.75).length;
    if (extended > 2) {
      return extended - 2
    }
    else {
      return 0;
    }
  }

  function detectAnyTwoFingerChoki(stretch, landmarks) {
    const fingers = ["index", "middle", "ring", "pinky"];
    const tips = { index: 8, middle: 12, ring: 16, pinky: 20 };
    let maxScore = 0;

    for (let i = 0; i < fingers.length; i++) {
      for (let j = i + 1; j < fingers.length; j++) {
        const f1 = fingers[i], f2 = fingers[j];
        const f1Stretch = stretch[f1], f2Stretch = stretch[f2];
        if (f1Stretch > 0.75 && f2Stretch > 0.75) {
          const between = fingers.filter(f => f !== f1 && f !== f2);
          const folded = between.map(f => 1 - stretch[f]).reduce((a, b) => a + b, 0) / between.length;
          const dx = Math.abs(landmarks[tips[f1]].x - landmarks[tips[f2]].x);
          const dy = Math.abs(landmarks[tips[f1]].y - landmarks[tips[f2]].y);
          const dist = Math.hypot(dx, dy);
          const score = folded * 0.6 + dist * 1.0;
          if (score > maxScore) maxScore = score;
        }
      }
    }

    return maxScore;
  }

  export function getScores(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length !== 21) return null;
    for (const point of landmarks) {
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y) || !Number.isFinite(point?.z)) return null;
    }

    const angles = getFingerAngles(landmarks);
    if (!Object.values(angles).every(Number.isFinite)) return null;
    const norm = angle => Math.min(1, Math.max(0, (angle - 30) / 50));

    const stretch = {
      index: norm(angles.index),
      middle: norm(angles.middle),
      ring: norm(angles.ring),
      pinky: norm(angles.pinky),
    };

    const center = landmarks[0];
    const tipIds = { index: 8, middle: 12, ring: 16, pinky: 20 };
    const dist = name => Math.hypot(landmarks[tipIds[name]].x - center.x, landmarks[tipIds[name]].y - center.y);

    const distIndex = dist("index"), distMiddle = dist("middle"), distRing = dist("ring"), distPinky = dist("pinky");
    const spreadX = Math.abs(landmarks[4].x - landmarks[20].x);
    const avgDist = (distIndex + distMiddle + distRing + distPinky) / 4;

    const paaRaw = ((stretch.index + stretch.middle + stretch.ring + stretch.pinky) / 4) * 0.8 + spreadX * 1.5 + avgDist * 1.8;
    const gooRaw = ((1 - stretch.index + 1 - stretch.middle + 1 - stretch.ring + 1 - stretch.pinky) / 4) * 1.2 + (1 / (1 + distIndex + distMiddle + distRing + distPinky));


    let chokiRaw = detectAnyTwoFingerChoki(stretch, landmarks) * 4
               + Math.abs(dist("index") - dist("middle")) * 0.7
               + detectSingleFingerChoki(stretch) * 0.8
               + detectChokiPeakStructure(landmarks) * 1.2;
    chokiRaw *= 0.1  +  0.3 * (3 - detectTooOpenForChoki(stretch)); // パーとの誤認抑制

    const total = gooRaw + chokiRaw + paaRaw;
    if (!Number.isFinite(total) || total <= 0) return null;
    const scores = {
      goo: gooRaw / total,
      choki: chokiRaw / total,
      paa: paaRaw / total
    };
    if (Object.values(scores).some(score => !Number.isFinite(score) || score < 0 || score > 1) ||
        Math.abs(scores.goo + scores.choki + scores.paa - 1) > 1e-9) {
      return null;
    }
    return scores;
  }


function getHandRotationDescription(landmarks) {
  const dx = landmarks[9].x - landmarks[0].x;
  const dy = landmarks[9].y - landmarks[0].y;
  const angleRad = Math.atan2(dy, dx); // -π〜π

  const deg = angleRad * (180 / Math.PI);

  if (deg > -30 && deg < 30) {
    return "手は右向きです。";
  } else if (deg > 60 && deg < 120) {
    return "手は下向きです。";
  } else if (deg < -60 && deg > -120) {
    return "手は上向きです。";
  } else {
    return "手は左向きです。";
  }
}

export function describeHandPose(landmarks) {
  const allFingerAngles = getFingerAngles(landmarks);
  const fingerAngleValues = [
      allFingerAngles.thumb,
      allFingerAngles.index,
      allFingerAngles.middle,
      allFingerAngles.ring,
      allFingerAngles.pinky
  ];
  const fingerNames = ["親指", "人差し指", "中指", "薬指", "小指"];
  const fingerTips = [4, 8, 12, 16, 20];
  const fingerBases = [2, 5, 9, 13, 17];

  const stretchDescriptions = fingerNames.map((name, i) => {
    const angle = fingerAngleValues[i];
    const norm = Math.max(0, Math.min(1, (180 - angle) / 90)); // norm = 0 for 180 deg (straight), 1 for 90 deg
    let state = "";
    if (norm < 0.15) { // angle > 166.5 degrees
      state = "まっすぐ伸ばしている"; // Straight
    } else if (norm < 0.4) { // 144 degrees < angle <= 166.5 degrees
      state = "やや曲げている";   // Slightly bent
    } else if (norm < 0.75) { // 112.5 degrees < angle <= 144 degrees
      state = "曲げている";       // Bent
    } else { // angle <= 112.5 degrees
      state = "深く曲げている";   // Deeply bent
    }
    return `${name}は${state}`;
  });

  const yOrder = fingerNames
    .map((name, i) => ({ name, y: landmarks[fingerTips[i]].y }))
    .sort((a, b) => a.y - b.y)
    .map(f => f.name);
  const heightComment = `指の高さは、${yOrder.join(" → ")} の順です。`;

  const dist_index_mid_x = Math.abs(landmarks[8].x - landmarks[12].x);
  const dist_pinky_mid_x = Math.abs(landmarks[20].x - landmarks[12].x);

  // Calculate symmetry score (ranges from 0 to 1, where 1 is more symmetric)
  // This score is based on how similar the horizontal distances of index and pinky tips are from the middle finger tip.
  const symmetry_score = 1 - (Math.abs(dist_index_mid_x - dist_pinky_mid_x) / (dist_index_mid_x + dist_pinky_mid_x + 1e-5)); // 1e-5 to prevent division by zero

  // Determine symmetry comment based on the score
  // If symmetry_score is high (e.g., > 0.75), it's considered symmetrical.
  const symmetryComment = symmetry_score < 0.60 ? "手は非対称に見えます。" : "手は左右対称に近いです。";

  const spread = Math.abs(landmarks[8].x - landmarks[20].x);
  const spreadComment = spread > 0.3 ? "指が広く開かれています。" :
                       spread < 0.1 ? "指がすぼめられています。" :
                       "指はやや開いています。";

  const directionComment = getHandRotationDescription(landmarks);

  // === Palm Orientation Calculation ===
  let palmOrientationComment = "";
  if (landmarks && landmarks.length > 17) { // Ensure necessary landmarks exist
      const p0 = landmarks[0];  // Wrist
      const p5 = landmarks[5];  // Index MCP
      const p17 = landmarks[17]; // Pinky MCP

      const v_wrist_indexMcp = subtractVectors(p5, p0);
      const v_wrist_pinkyMcp = subtractVectors(p17, p0);

      // Calculate palm normal vector (order might matter for direction, may need to flip)
      // Assuming a typical right hand, cross(wrist-to-index, wrist-to-pinky) might point outwards from palm.
      // If it points inwards, we can flip it or cross in reverse order.
      let palmNormal = crossProduct(v_wrist_indexMcp, v_wrist_pinkyMcp);
      palmNormal = normalizeVector(palmNormal);

      // Check if normal needs flipping. For a typical right hand, palm facing camera (Z towards user),
      // the normal's Z should be positive. If landmark 9 (middle MCP) is further from camera
      // than landmark 0 (wrist) when palm faces camera, Z component of normal should be positive.
      // This is a heuristic - MediaPipe's handedness might be useful here if available.
      // For now, let's assume this direction is generally okay and proceed.
      // A more robust method would use more landmarks or handedness if provided by MediaPipe.

      const { x: nx, y: ny, z: nz } = palmNormal;
      let palmPrimaryDirection = "";
      let palmSecondaryDirection = "";
      const threshold = 0.5; // Increased threshold for clearer primary direction
      const secondaryThreshold = 0.3;

      if (Math.abs(nz) > threshold) {
          palmPrimaryDirection = nz > 0 ? "palm facing towards you" : "palm facing away from you (back of hand towards you)";
      } else if (Math.abs(nx) > threshold) {
          palmPrimaryDirection = nx > 0 ? "palm facing right" : "palm facing left";
      } else if (Math.abs(ny) > threshold) {
          palmPrimaryDirection = ny > 0 ? "palm facing downwards" : "palm facing upwards";
      } else {
          palmPrimaryDirection = "palm orientation is complex"; // Neither axis is dominant
      }

      // Attempt to add a secondary direction for more nuance
      if (palmPrimaryDirection.startsWith("palm facing towards you") || palmPrimaryDirection.startsWith("palm facing away")) {
          if (Math.abs(nx) > secondaryThreshold) {
              palmSecondaryDirection = nx > 0 ? " and slightly right" : " and slightly left";
          } else if (Math.abs(ny) > secondaryThreshold) {
              palmSecondaryDirection = ny > 0 ? " and slightly downwards" : " and slightly upwards";
          }
      } else if (palmPrimaryDirection.startsWith("palm facing right") || palmPrimaryDirection.startsWith("palm facing left")) {
           if (Math.abs(nz) > secondaryThreshold) {
              palmSecondaryDirection = nz > 0 ? " and slightly towards you" : " and slightly away from you";
          } else if (Math.abs(ny) > secondaryThreshold) {
              palmSecondaryDirection = ny > 0 ? " and slightly downwards" : " and slightly upwards";
          }
      } else if (palmPrimaryDirection.startsWith("palm facing downwards") || palmPrimaryDirection.startsWith("palm facing upwards")) {
          if (Math.abs(nx) > secondaryThreshold) {
              palmSecondaryDirection = nx > 0 ? " and slightly right" : " and slightly left";
          } else if (Math.abs(nz) > secondaryThreshold) {
              palmSecondaryDirection = nz > 0 ? " and slightly towards you" : " and slightly away from you";
          }
      }

      palmOrientationComment = `The ${palmPrimaryDirection}${palmSecondaryDirection}.`;
  }

  // === Finger Orientation Calculation ===
  let indexFingerOrientationComment = "";
  let thumbOrientationComment = "";

  if (landmarks && landmarks.length > 8) { // For Index Finger (landmarks 6 and 8)
      const indexPip = landmarks[6];
      const indexTip = landmarks[8];
      const indexDirVec = normalizeVector(subtractVectors(indexTip, indexPip));

      // Describe index finger direction (similar logic to palm, but with "pointing")
      // Let's use a simplified description for now, focusing on the primary axis
      const { x: ix, y: iy, z: iz } = indexDirVec;
      let indexPrimaryDir = "";
      const fingerThreshold = 0.5; // Threshold for being considered pointing in a primary direction

      if (Math.abs(iz) > fingerThreshold) {
          indexPrimaryDir = iz > 0 ? "pointing towards you" : "pointing away from you";
      } else if (Math.abs(ix) > fingerThreshold) {
          indexPrimaryDir = ix > 0 ? "pointing right" : "pointing left";
      } else if (Math.abs(iy) > fingerThreshold) {
          indexPrimaryDir = iy > 0 ? "pointing downwards" : "pointing upwards";
      } else {
          // If no dominant axis, describe using the two most dominant
          const absX = Math.abs(ix);
          const absY = Math.abs(iy);
          const absZ = Math.abs(iz);
          if (absX > absY && absX > absZ) { // X is dominant if not meeting threshold
               indexPrimaryDir = ix > 0 ? "pointing mostly right" : "pointing mostly left";
          } else if (absY > absX && absY > absZ) { // Y is dominant
               indexPrimaryDir = iy > 0 ? "pointing mostly downwards" : "pointing mostly upwards";
          } else { // Z is dominant
               indexPrimaryDir = iz > 0 ? "pointing mostly towards you" : "pointing mostly away from you";
          }
      }
      indexFingerOrientationComment = `Index finger ${indexPrimaryDir}.`;
  }

  if (landmarks && landmarks.length > 4) { // For Thumb (landmarks 2 and 4)
      const thumbBase = landmarks[2]; // Using landmark 2 as a general base for direction
      const thumbTip = landmarks[4];
      const thumbDirVec = normalizeVector(subtractVectors(thumbTip, thumbBase));

      const { x: tx, y: ty, z: tz } = thumbDirVec;
      let thumbPrimaryDir = "";
      const thumbFingerThreshold = 0.5;

      if (Math.abs(tz) > thumbFingerThreshold) {
          thumbPrimaryDir = tz > 0 ? "pointing towards you" : "pointing away from you";
      } else if (Math.abs(tx) > thumbFingerThreshold) {
          thumbPrimaryDir = tx > 0 ? "pointing right" : "pointing left";
      } else if (Math.abs(ty) > thumbFingerThreshold) {
          thumbPrimaryDir = ty > 0 ? "pointing downwards" : "pointing upwards";
      } else {
          const absX = Math.abs(tx);
          const absY = Math.abs(ty);
          const absZ = Math.abs(tz);
          if (absX > absY && absX > absZ) {
               thumbPrimaryDir = tx > 0 ? "pointing mostly right" : "pointing mostly left";
          } else if (absY > absX && absY > absZ) {
               thumbPrimaryDir = ty > 0 ? "pointing mostly downwards" : "pointing mostly upwards";
          } else {
               thumbPrimaryDir = tz > 0 ? "pointing mostly towards you" : "pointing mostly away from you";
          }
      }
      thumbOrientationComment = `Thumb ${thumbPrimaryDir}.`;
  }

  return `この手は、${stretchDescriptions.join("、")}。${heightComment} ${symmetryComment} ${spreadComment} ${directionComment} ${palmOrientationComment} ${indexFingerOrientationComment} ${thumbOrientationComment}`;
}
