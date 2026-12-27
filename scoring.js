import { criterionName, isImpressionScore } from './shared/impression.js';

export const RPS_WEIGHT = 0.65;
export const AI_WEIGHT = 0.35;

const hands = ['goo', 'choki', 'paa'];
const matchups = [[0, 1, -1], [-1, 0, 1], [1, -1, 0]];

function rpsAdvantage(p1, p2) {
  let diffScore = 0;
  for (const [i, hand] of hands.entries()) {
    for (let j = i + 1; j < hands.length; j++) {
      const opponent = hands[j];
      // Pair opposite matchups so swapping the players reverses the sign exactly.
      diffScore += (p1[hand] * p2[opponent] - p2[hand] * p1[opponent]) * matchups[i][j];
    }
  }
  return Math.max(-1, Math.min(1, diffScore));
}

function scorePair(advantage) {
  return { p1: 50 + 50 * advantage, p2: 50 - 50 * advantage };
}

function displayedScores(advantage) {
  // Round the signed distance from 50 so both sides stay complementary, even at half-tenths.
  const tenths = Math.sign(advantage) * Math.round(Math.abs(advantage) * 500 + 500 * Number.EPSILON);
  return { p1: (500 + tenths) / 10, p2: (500 - tenths) / 10 };
}

function scoreWinner({ p1, p2 }) {
  if (p1 === p2) return null;
  return p1 > p2 ? 1 : 2;
}

export function calculateVersusScore(p1, p2, criterionId) {
  const advantage = rpsAdvantage(p1.scores, p2.scores);
  const criterion = criterionName(criterionId);
  const impressions = [p1.impression, p2.impression];
  const useAi = criterion && impressions.every(impression =>
    impression?.impressionCriterion === criterion && isImpressionScore(impression.impressionScore));
  const ai = useAi ? (p1.impression.impressionScore - p2.impression.impressionScore) / 100 : null;
  const rps = displayedScores(advantage);
  const total = ai === null ? rps : displayedScores(RPS_WEIGHT * advantage + AI_WEIGHT * ai);
  const rpsWinner = scoreWinner(rps);
  const winner = scoreWinner(total);

  return {
    rps,
    ai: ai === null ? null : scorePair(ai),
    total,
    winner,
    comeback: winner !== null && rpsWinner !== null && winner !== rpsWinner,
  };
}
