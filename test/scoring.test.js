import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateVersusScore } from '../scoring.js';

const rock = { goo: 1, choki: 0, paa: 0 };
const scissors = { goo: 0, choki: 1, paa: 0 };
const paper = { goo: 0, choki: 0, paa: 1 };

function mixAgainstRock(advantage) {
  return {
    goo: 1 - Math.abs(advantage),
    choki: Math.max(0, -advantage),
    paa: Math.max(0, advantage),
  };
}

function hand(scores, score, impressionCriterion = '力強さ') {
  return {
    scores,
    impression: score === undefined ? undefined : { impressionCriterion, impressionScore: score },
  };
}

function scoreMatch(advantage, p1Impression, p2Impression) {
  return calculateVersusScore(hand(mixAgainstRock(advantage), p1Impression), hand(rock, p2Impression), 'power');
}

test('uses the existing rock, scissors, paper matchup matrix and falls back to 100% RPS', () => {
  for (const [winningHand, losingHand] of [[rock, scissors], [scissors, paper], [paper, rock]]) {
    const result = calculateVersusScore(hand(winningHand), hand(losingHand), 'power');
    assert.deepEqual(result.rps, { p1: 100, p2: 0 });
    assert.deepEqual(result.total, { p1: 100, p2: 0 });
    assert.equal(result.winner, 1);
    assert.equal(result.ai, null);
    assert.equal(result.comeback, false);

    const reversed = calculateVersusScore(hand(losingHand), hand(winningHand), 'power');
    assert.deepEqual(reversed.total, { p1: 0, p2: 100 });
    assert.equal(reversed.winner, 2);
  }
});

test('combines continuous RPS and AI advantages with 65:35 weighting', () => {
  const examples = [
    { rps: 45, ai: [85, 60], total: [51.1, 48.9], winner: 1, comeback: true },
    { rps: 30, ai: [90, 60], total: [42.2, 57.8], winner: 2, comeback: false },
    { rps: 20, ai: [99, 40], total: [40.8, 59.2], winner: 2, comeback: false },
    { rps: 50, ai: [80, 80], total: [50, 50], winner: null, comeback: false },
    { rps: 50, ai: [90, 60], total: [55.3, 44.7], winner: 1, comeback: false },
  ];
  for (const { rps, ai, total, winner, comeback } of examples) {
    const result = scoreMatch((rps - 50) / 50, ...ai);
    assert.deepEqual(result.rps, { p1: rps, p2: 100 - rps });
    assert.equal(result.ai.p1, 50 + (ai[0] - ai[1]) / 2);
    assert.equal(result.ai.p2, 50 - (ai[0] - ai[1]) / 2);
    assert.deepEqual(result.total, { p1: total[0], p2: total[1] });
    assert.equal(result.winner, winner);
    assert.equal(result.comeback, comeback);
  }
});

test('keeps equal impressions neutral and bounds a maximum AI difference', () => {
  assert.deepEqual(scoreMatch(.1, 85, 85).total, { p1: 53.3, p2: 46.7 });
  assert.deepEqual(scoreMatch(0, 100, 1).total, { p1: 67.3, p2: 32.7 });
  assert.equal(scoreMatch(-1, 100, 1).winner, 2);
  assert.deepEqual(scoreMatch(1, 100, 1).total, { p1: 99.8, p2: .2 });
});

test('swaps all score components, winners, and comebacks with the players', () => {
  const mixedHand = { goo: .21, choki: .36, paa: .43 };
  for (const [p1, p2] of [
    [hand(mixAgainstRock(-.1), 85), hand(rock, 60)],
    [hand(mixedHand, 51), hand(mixAgainstRock(.33), 60)],
    [hand(mixedHand, 1), hand(mixedHand, 1)],
  ]) {
    const result = calculateVersusScore(p1, p2, 'power');
    const reverse = calculateVersusScore(p2, p1, 'power');
    for (const part of ['rps', 'ai', 'total']) {
      assert.deepEqual(result[part], { p1: reverse[part].p2, p2: reverse[part].p1 });
    }
    assert.equal(reverse.winner, result.winner === null ? null : 3 - result.winner);
    assert.equal(reverse.comeback, result.comeback);
  }
});

test('rounds symmetrically about 50 and decides the result from the displayed tenths', () => {
  for (const [advantage, expected] of [
    [.00099999, { p1: 50, p2: 50 }],
    [-.00099999, { p1: 50, p2: 50 }],
    [.001, { p1: 50.1, p2: 49.9 }],
    [-.001, { p1: 49.9, p2: 50.1 }],
    [.003, { p1: 50.2, p2: 49.8 }],
    [-.003, { p1: 49.8, p2: 50.2 }],
  ]) {
    const { rps, total } = scoreMatch(advantage);
    assert.deepEqual(rps, expected);
    assert.deepEqual(total, expected);
  }

  const almostEvenWithAi = scoreMatch(-.054, 90, 80);
  assert.deepEqual(almostEvenWithAi.total, { p1: 50, p2: 50 });
  assert.equal(almostEvenWithAi.winner, null);
  assert.equal(almostEvenWithAi.comeback, false);

  for (let step = -1_000; step <= 1_000; step++) {
    const { rps, total, winner } = scoreMatch(step / 1_000, 73, 56);
    assert.equal(rps.p1 + rps.p2, 100);
    assert.equal(total.p1 + total.p2, 100);
    assert.ok(total.p1 >= 0 && total.p2 >= 0);
    assert.equal(winner, total.p1 === total.p2 ? null : total.p1 > total.p2 ? 1 : 2);
  }
});

test('classifies comebacks from the displayed RPS scores while weighting the raw advantage', () => {
  for (const [advantage, p1Rps, p1Total, comeback] of [
    [-.0009, 50, 50.1, false],
    [-.001, 49.9, 50.1, true],
  ]) {
    const first = hand(mixAgainstRock(advantage), 81);
    const second = hand(rock, 80);
    for (const [p1, p2, rps, total, winner] of [
      [first, second, p1Rps, p1Total, 1],
      [second, first, 100 - p1Rps, 100 - p1Total, 2],
    ]) {
      const result = calculateVersusScore(p1, p2, 'power');
      assert.deepEqual(result.rps, { p1: rps, p2: 100 - rps });
      assert.deepEqual(result.total, { p1: total, p2: 100 - total });
      assert.equal(result.winner, winner);
      assert.equal(result.comeback, comeback);
    }
  }
});

test('excludes AI if either score is missing or invalid, or the criteria fail to match', () => {
  const p1 = hand(mixAgainstRock(-.1), 85);
  const p2 = hand(rock, 60);
  for (const [first, second, criterion] of [
    [hand(p1.scores), p2, 'power'],
    [p1, hand(p2.scores), 'power'],
    [hand(p1.scores), hand(p2.scores), 'power'],
    [p1, hand(p2.scores, 0), 'power'],
    [p1, hand(p2.scores, 101), 'power'],
    [p1, hand(p2.scores, '60'), 'power'],
    [p1, hand(p2.scores, 60, '神秘性'), 'power'],
    [p1, p2, 'mystery'],
    [p1, p2, '力強さ'],
  ]) {
    const result = calculateVersusScore(first, second, criterion);
    assert.equal(result.ai, null);
    assert.deepEqual(result.total, { p1: 45, p2: 55 });
    assert.equal(result.winner, 2);
    assert.equal(result.comeback, false);
  }
});
