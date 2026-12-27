export const IMPRESSION_CRITERIA = Object.freeze({
  power: '力強さ',
  artistry: '芸術性',
  intimidation: '威圧感',
  originality: '独創性',
  mystery: '神秘性',
  stability: '安定感',
  precision: '緻密さ',
  audacity: '大胆不敵さ',
});

export const AI_TEXT_LIMITS = Object.freeze({
  label: 32,
  impressionComment: 120,
  battleComment: 140,
});

const criterionIds = Object.keys(IMPRESSION_CRITERIA);

export function selectCriterionId() {
  return criterionIds[Math.floor(Math.random() * criterionIds.length)];
}

export function criterionName(id) {
  return typeof id === 'string' && Object.hasOwn(IMPRESSION_CRITERIA, id)
    ? IMPRESSION_CRITERIA[id]
    : undefined;
}

export function isImpressionScore(score) {
  return Number.isInteger(score) && score >= 1 && score <= 100;
}
