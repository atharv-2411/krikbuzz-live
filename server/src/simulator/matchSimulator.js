import { prisma } from '../config/db.js';
import { getDemoMatchId, getSimulatorIntervalMs } from '../config/env.js';
import { appendBall, ensureDemoMatch } from '../services/matchService.js';
import {
  calculateInningsScoreboard,
  DEFAULT_MAX_OVERS,
  getActiveCycleStartInnings,
} from '../utils/scoreboard.js';

export const TEAM_A_BATTERS = [
  'A. Sharma',
  'R. Verma',
  'V. Kohli',
  'S. Yadav',
  'R. Pant',
  'H. Pandya',
  'R. Jadeja',
  'A. Patel',
  'J. Bumrah',
  'M. Siraj',
  'A. Singh',
];

export const TEAM_B_BATTERS = [
  'D. Warner',
  'T. Head',
  'M. Marsh',
  'G. Maxwell',
  'M. Stoinis',
  'T. David',
  'M. Wade',
  'P. Cummins',
  'M. Starc',
  'A. Zampa',
  'J. Hazlewood',
];

export const TEAM_A_BOWLERS = [
  'J. Bumrah',
  'M. Siraj',
  'A. Singh',
  'H. Pandya',
  'R. Jadeja',
  'A. Patel',
];

export const TEAM_B_BOWLERS = [
  'M. Starc',
  'J. Hazlewood',
  'P. Cummins',
  'A. Zampa',
  'G. Maxwell',
  'M. Stoinis',
];

const WICKET_TYPES = ['BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT', 'STUMPED'];
const MAX_WICKETS = 10;

/**
 * Maps a uniform random number in [0, 1) to a realistic T20 delivery outcome.
 */
export function pickDeliveryOutcome(roll = Math.random(), secondaryRoll = Math.random()) {
  const r = Math.min(Math.max(roll, 0), 0.999999);
  const s = Math.min(Math.max(secondaryRoll, 0), 0.999999);

  if (r < 0.28) {
    return { runs: 0, extras: 0, extraType: 'NONE', wickets: 0, wicketType: null, isLegal: true };
  }
  if (r < 0.56) {
    return { runs: 1, extras: 0, extraType: 'NONE', wickets: 0, wicketType: null, isLegal: true };
  }
  if (r < 0.68) {
    return { runs: 2, extras: 0, extraType: 'NONE', wickets: 0, wicketType: null, isLegal: true };
  }
  if (r < 0.70) {
    return { runs: 3, extras: 0, extraType: 'NONE', wickets: 0, wicketType: null, isLegal: true };
  }
  if (r < 0.82) {
    return { runs: 4, extras: 0, extraType: 'NONE', wickets: 0, wicketType: null, isLegal: true };
  }
  if (r < 0.89) {
    return { runs: 6, extras: 0, extraType: 'NONE', wickets: 0, wicketType: null, isLegal: true };
  }
  if (r < 0.925) {
    return { runs: 0, extras: 1, extraType: 'WIDE', wickets: 0, wicketType: null, isLegal: false };
  }
  if (r < 0.945) {
    const batRunsOnNoBall = s < 0.5 ? 0 : s < 0.8 ? 1 : 4;
    return {
      runs: batRunsOnNoBall,
      extras: 1,
      extraType: 'NO_BALL',
      wickets: 0,
      wicketType: null,
      isLegal: false,
    };
  }
  if (r < 0.96) {
    const extraType = s < 0.5 ? 'LEG_BYE' : 'BYE';
    return { runs: 0, extras: 1, extraType, wickets: 0, wicketType: null, isLegal: true };
  }

  const wicketType = WICKET_TYPES[Math.floor(s * WICKET_TYPES.length)];
  return {
    runs: 0,
    extras: 0,
    extraType: 'NONE',
    wickets: 1,
    wicketType,
    isLegal: true,
  };
}

export function getLineupsForInnings(inningsNumber) {
  const isOdd = inningsNumber % 2 === 1;
  return {
    batters: isOdd ? TEAM_A_BATTERS : TEAM_B_BATTERS,
    bowlers: isOdd ? TEAM_B_BOWLERS : TEAM_A_BOWLERS,
  };
}

/**
 * Pure state-transition helper computing the next Ball payload and optional Match update.
 */
export function buildNextDelivery(
  match,
  currentInningsBalls,
  firstInningsRuns,
  outcome,
  options = {}
) {
  const maxOvers = options.maxOvers ?? DEFAULT_MAX_OVERS;
  const maxLegalBalls = maxOvers * 6;
  const innings = Math.max(1, Number(match.currentInnings) || 1);
  const cycleStart = getActiveCycleStartInnings(innings);
  const isSecondInningsOfCycle = innings === cycleStart + 1;

  const scoreBefore = calculateInningsScoreboard(currentInningsBalls, innings);
  const { batters, bowlers } = getLineupsForInnings(innings);

  const overNumber = Math.floor(scoreBefore.legalBalls / 6) + 1;
  // Legal deliveries advance 1..6; illegal deliveries (wide/no-ball) keep the current legal ball index.
  const ballNumber = outcome.isLegal
    ? (scoreBefore.legalBalls % 6) + 1
    : scoreBefore.legalBalls % 6;

  const strikerIndex = Math.min(scoreBefore.wickets, batters.length - 1);
  const batsman = batters[strikerIndex];
  const bowler = bowlers[(overNumber - 1) % bowlers.length];
  const dismissedBatsman = outcome.wickets > 0 ? batsman : null;

  const totalRunsAfter = scoreBefore.totalRuns + outcome.runs + outcome.extras;
  const wicketsAfter = scoreBefore.wickets + outcome.wickets;
  const legalBallsAfter = scoreBefore.legalBalls + (outcome.isLegal ? 1 : 0);

  let matchUpdate = { status: 'LIVE' };

  const inningsEndedByWicketsOrOvers =
    wicketsAfter >= MAX_WICKETS || legalBallsAfter >= maxLegalBalls;

  if (!isSecondInningsOfCycle && inningsEndedByWicketsOrOvers) {
    matchUpdate = { status: 'INNINGS_BREAK' };
  } else if (isSecondInningsOfCycle) {
    const target = (Number(firstInningsRuns) || 0) + 1;
    if (totalRunsAfter >= target || inningsEndedByWicketsOrOvers) {
      matchUpdate = { status: 'COMPLETED' };
    }
  }

  return {
    innings,
    overNumber,
    ballNumber,
    batsman,
    bowler,
    runs: outcome.runs,
    extras: outcome.extras,
    extraType: outcome.extraType,
    wickets: outcome.wickets,
    wicketType: outcome.wicketType,
    dismissedBatsman,
    isLegal: outcome.isLegal,
    commentary: null,
    matchUpdate,
  };
}

export class MatchSimulator {
  constructor(options = {}) {
    this.db = options.db ?? prisma;
    this.matchId = options.matchId ?? getDemoMatchId();
    this.intervalMs = options.intervalMs ?? getSimulatorIntervalMs();
    this.maxOvers = options.maxOvers ?? DEFAULT_MAX_OVERS;
    this.rng = options.rng ?? Math.random;
    this.onBallPersisted = options.onBallPersisted ?? null;
    this.onError =
      options.onError ??
      ((err) => {
        console.error(`Simulator error for match "${this.matchId}":`, err?.message || err);
      });

    this._running = false;
    this._timer = null;
    this._inFlight = null;
    this._cachedMatch = null;
    this._cachedCycleStart = null;
    this._cachedCycleBalls = null;
  }

  isRunning() {
    return this._running;
  }

  start() {
    if (this._running) {
      return false;
    }

    this._running = true;
    this._scheduleNext(this.intervalMs);
    return true;
  }

  _scheduleNext(delayMs = this.intervalMs) {
    if (!this._running) return;

    this._timer = setTimeout(async () => {
      this._timer = null;
      if (!this._running) return;

      const startedAt = Date.now();
      try {
        this._inFlight = this.tick();
        await this._inFlight;
      } catch (err) {
        // Drop cache on error so the next tick resynchronizes from PostgreSQL.
        this._invalidateCache();
        this.onError(err);
      } finally {
        this._inFlight = null;
        if (this._running) {
          // Drift-compensated scheduling keeps cadence <= 3s even with remote DB latency.
          const elapsedMs = Date.now() - startedAt;
          const nextDelayMs = Math.max(50, this.intervalMs - elapsedMs);
          this._scheduleNext(nextDelayMs);
        }
      }
    }, delayMs);

    if (typeof this._timer.unref === 'function') {
      this._timer.unref();
    }
  }

  _invalidateCache() {
    this._cachedMatch = null;
    this._cachedCycleStart = null;
    this._cachedCycleBalls = null;
  }

  async _ensureStateLoaded() {
    if (this._cachedMatch && this._cachedCycleBalls !== null) {
      return;
    }

    const match = await ensureDemoMatch(this.db, { matchId: this.matchId });
    const cycleStart = getActiveCycleStartInnings(match.currentInnings);
    const cycleBalls = await this.db.ball.findMany({
      where: {
        matchId: match.id,
        innings: { gte: cycleStart },
      },
      orderBy: { seq: 'asc' },
    });

    this._cachedMatch = match;
    this._cachedCycleStart = cycleStart;
    this._cachedCycleBalls = cycleBalls;
  }

  async stop() {
    this._running = false;
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (this._inFlight) {
      await this._inFlight.catch(() => {});
    }
    this._invalidateCache();
  }

  /**
   * Executes one simulator step: advances status if in break/completed, or persists the next delivery.
   */
  async tick() {
    await this._ensureStateLoaded();
    const match = this._cachedMatch;

    // Transition cleanly between innings or start a fresh cycle without deleting historical balls.
    if (match.status === 'INNINGS_BREAK' || match.status === 'COMPLETED') {
      const nextInnings = match.currentInnings + 1;
      const updated = await this.db.match.update({
        where: { id: match.id },
        data: {
          currentInnings: nextInnings,
          status: 'LIVE',
        },
      });
      this._cachedMatch = updated;
      const nextCycleStart = getActiveCycleStartInnings(updated.currentInnings);
      if (nextCycleStart !== this._cachedCycleStart) {
        this._cachedCycleStart = nextCycleStart;
        this._cachedCycleBalls = [];
      }
      return { transitioned: true, match: updated, ball: null };
    }

    const cycleStart = this._cachedCycleStart;
    const cycleBalls = this._cachedCycleBalls;

    const currentInningsBalls = cycleBalls.filter(
      (ball) => ball.innings === match.currentInnings
    );
    const firstInningsScore = calculateInningsScoreboard(cycleBalls, cycleStart);

    const outcome = pickDeliveryOutcome(this.rng(), this.rng());
    const delivery = buildNextDelivery(
      match,
      currentInningsBalls,
      firstInningsScore.totalRuns,
      outcome,
      { maxOvers: this.maxOvers }
    );

    const persisted = await appendBall(match.id, delivery, this.db);
    this._cachedMatch = persisted.match;
    this._cachedCycleBalls.push(persisted.ball);

    if (typeof this.onBallPersisted === 'function') {
      await this.onBallPersisted(persisted);
    }

    return { transitioned: false, ...persisted };
  }
}

let activeDemoSimulator = null;

export function getDemoSimulator() {
  return activeDemoSimulator;
}

/**
 * Starts the singleton demo simulator for the current Node.js process.
 * Safe to call repeatedly — prevents duplicate simulator loops.
 */
export function startDemoSimulator(options = {}) {
  if (activeDemoSimulator && activeDemoSimulator.isRunning()) {
    return activeDemoSimulator;
  }

  activeDemoSimulator = new MatchSimulator(options);
  activeDemoSimulator.start();
  return activeDemoSimulator;
}

export async function stopDemoSimulator() {
  if (!activeDemoSimulator) return;

  const sim = activeDemoSimulator;
  activeDemoSimulator = null;
  await sim.stop();
}
