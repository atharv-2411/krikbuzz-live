export const ALLOWED_PREDICTION_BUCKETS = ['0-5', '6-10', '11+'];

const API_TO_DB_BUCKET = {
  '0-5': 'LOW',
  '6-10': 'MEDIUM',
  '11+': 'HIGH',
};

const DB_TO_API_BUCKET = {
  LOW: '0-5',
  MEDIUM: '6-10',
  HIGH: '11+',
  // Defensive mapping for any legacy row using the fourth enum value.
  VERY_HIGH: '11+',
};

const BUCKET_INDEX = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

export const PREDICTION_POINTS = {
  EXACT: 10,
  ADJACENT: 3,
  INCORRECT: 0,
};

export function apiBucketToDb(bucket) {
  return API_TO_DB_BUCKET[bucket] ?? null;
}

export function dbBucketToApi(dbBucket) {
  return DB_TO_API_BUCKET[dbBucket] ?? null;
}

export function runsToBucket(totalRuns) {
  const runs = Math.max(0, Number(totalRuns) || 0);
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function calculateOverRuns(overBalls) {
  let total = 0;
  for (const ball of overBalls) {
    total += (Number(ball.runs) || 0) + (Number(ball.extras) || 0);
  }
  return total;
}

export function countLegalDeliveries(overBalls) {
  let count = 0;
  for (const ball of overBalls) {
    if (ball.isLegal === true) count += 1;
  }
  return count;
}

/**
 * Computes points strictly on the server:
 * - exact bucket: 10
 * - adjacent bucket: 3
 * - otherwise: 0
 */
export function calculatePredictionPoints(predictedApiBucket, actualRuns) {
  const predictedIdx = BUCKET_INDEX[predictedApiBucket];
  if (predictedIdx === undefined) {
    throw new Error(`Invalid prediction bucket: ${predictedApiBucket}`);
  }

  const actualBucket = runsToBucket(actualRuns);
  const actualIdx = BUCKET_INDEX[actualBucket];
  const distance = Math.abs(predictedIdx - actualIdx);

  if (distance === 0) return PREDICTION_POINTS.EXACT;
  if (distance === 1) return PREDICTION_POINTS.ADJACENT;
  return PREDICTION_POINTS.INCORRECT;
}

/**
 * Determines whether an over should be settled based on persisted balls and match status.
 */
export function shouldSettleOver(overBalls, matchStatus) {
  if (!overBalls || overBalls.length === 0) return false;
  if (countLegalDeliveries(overBalls) >= 6) return true;
  return matchStatus === 'INNINGS_BREAK' || matchStatus === 'COMPLETED';
}
