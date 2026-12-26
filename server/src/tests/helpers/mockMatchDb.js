function applySelect(row, select) {
  if (!row || !select) return row ? { ...row } : null;
  const out = {};
  for (const [k, v] of Object.entries(select)) {
    if (v && k in row) out[k] = row[k];
  }
  return out;
}

/**
 * In-memory Prisma-compatible mock DB for match, ball, prediction, and simulator tests.
 * Enforces unique (matchId, seq) and (userId, matchId, innings, overNumber) constraints
 * and serializes transactions.
 */
export function createMockMatchDb() {
  const matches = new Map();
  const users = new Map();
  const predictions = new Map();
  const balls = [];
  const chatMessages = [];
  let ballIdCounter = 1;
  let userIdCounter = 1;
  let predictionIdCounter = 1;
  let chatMessageIdCounter = 1;

  const userOps = {
    async create({ data, select }) {
      for (const existing of users.values()) {
        if (existing.email === data.email) {
          const err = new Error('Unique constraint failed on email');
          err.code = 'P2002';
          throw err;
        }
      }
      const record = {
        id: data.id ?? `user-${userIdCounter++}`,
        name: data.name,
        email: data.email,
        passwordHash: data.passwordHash,
        role: data.role ?? 'FAN',
        createdAt: new Date(),
      };
      users.set(record.id, record);
      return applySelect(record, select);
    },

    async findUnique({ where, select }) {
      let found = null;
      if (where.id) {
        found = users.get(where.id) ?? null;
      } else if (where.email) {
        for (const existing of users.values()) {
          if (existing.email === where.email) {
            found = existing;
            break;
          }
        }
      }
      return found ? applySelect(found, select) : null;
    },
  };

  const predictionOps = {
    async findUnique({ where, select }) {
      const key = where.userId_matchId_innings_overNumber;
      let found = null;
      if (key) {
        for (const pred of predictions.values()) {
          if (
            pred.userId === key.userId &&
            pred.matchId === key.matchId &&
            pred.innings === key.innings &&
            pred.overNumber === key.overNumber
          ) {
            found = pred;
            break;
          }
        }
      } else if (where.id) {
        found = predictions.get(where.id) ?? null;
      }
      return found ? applySelect(found, select) : null;
    },

    async findMany({ where = {}, select, orderBy } = {}) {
      let result = [...predictions.values()].filter((p) => {
        if (where.matchId !== undefined && p.matchId !== where.matchId) return false;
        if (where.userId !== undefined && p.userId !== where.userId) return false;
        if (where.innings !== undefined && p.innings !== where.innings) return false;
        if (where.overNumber !== undefined && p.overNumber !== where.overNumber) {
          return false;
        }
        if (Object.prototype.hasOwnProperty.call(where, 'points')) {
          if (where.points === null && p.points !== null) return false;
          if (
            where.points &&
            typeof where.points === 'object' &&
            where.points.not === null &&
            p.points === null
          ) {
            return false;
          }
        }
        return true;
      });

      if (Array.isArray(orderBy)) {
        result.sort((a, b) => {
          for (const rule of orderBy) {
            const [field, dir] = Object.entries(rule)[0];
            if (a[field] !== b[field]) {
              return dir === 'desc' ? b[field] - a[field] : a[field] - b[field];
            }
          }
          return 0;
        });
      }

      if (!select) {
        return result.map((p) => ({ ...p }));
      }

      return result.map((p) => {
        const out = {};
        for (const [k, v] of Object.entries(select)) {
          if (k === 'user' && v && typeof v === 'object') {
            const user = users.get(p.userId) ?? null;
            out.user = user ? applySelect(user, v.select) : null;
          } else if (v && k in p) {
            out[k] = p[k];
          }
        }
        return out;
      });
    },

    async create({ data }) {
      for (const existing of predictions.values()) {
        if (
          existing.userId === data.userId &&
          existing.matchId === data.matchId &&
          existing.innings === data.innings &&
          existing.overNumber === data.overNumber
        ) {
          const err = new Error(
            'Unique constraint failed on (userId, matchId, innings, overNumber)'
          );
          err.code = 'P2002';
          throw err;
        }
      }

      const record = {
        id: `pred-${predictionIdCounter++}`,
        userId: data.userId,
        matchId: data.matchId,
        innings: data.innings,
        overNumber: data.overNumber,
        bucket: data.bucket,
        points: data.points ?? null,
        createdAt: new Date(),
      };
      predictions.set(record.id, record);
      return { ...record };
    },

    async updateMany({ where = {}, data }) {
      let count = 0;
      for (const [id, pred] of predictions.entries()) {
        if (where.id !== undefined && pred.id !== where.id) continue;
        if (
          Object.prototype.hasOwnProperty.call(where, 'points') &&
          where.points === null &&
          pred.points !== null
        ) {
          continue;
        }
        predictions.set(id, { ...pred, ...data });
        count += 1;
      }
      return { count };
    },
  };

  const matchOps = {
    async upsert({ where, update, create }) {
      const existing = matches.get(where.id);
      if (existing) {
        const updated = { ...existing, ...update };
        matches.set(where.id, updated);
        return { ...updated };
      }
      const created = {
        id: create.id,
        title: create.title,
        status: create.status ?? 'UPCOMING',
        currentInnings: create.currentInnings ?? 1,
        createdAt: create.createdAt ?? new Date(),
      };
      matches.set(created.id, created);
      return { ...created };
    },

    async findMany({ orderBy } = {}) {
      const list = [...matches.values()].map((m) => ({ ...m }));
      if (orderBy?.createdAt === 'asc') {
        list.sort((a, b) => a.createdAt - b.createdAt);
      }
      return list;
    },

    async findUnique({ where }) {
      const found = matches.get(where.id);
      return found ? { ...found } : null;
    },

    async update({ where, data }) {
      const existing = matches.get(where.id);
      if (!existing) {
        const err = new Error('Record not found');
        err.code = 'P2025';
        throw err;
      }
      const updated = { ...existing, ...data };
      matches.set(where.id, updated);
      return { ...updated };
    },
  };

  const ballOps = {
    async findMany({ where = {}, orderBy, take } = {}) {
      let result = balls.filter((b) => {
        if (where.matchId !== undefined && b.matchId !== where.matchId) return false;
        if (where.seq?.gt !== undefined && !(b.seq > where.seq.gt)) return false;
        if (typeof where.innings === 'number' && b.innings !== where.innings) {
          return false;
        }
        if (where.innings?.gte !== undefined && !(b.innings >= where.innings.gte)) {
          return false;
        }
        if (where.overNumber !== undefined && b.overNumber !== where.overNumber) {
          return false;
        }
        return true;
      });

      if (orderBy?.seq === 'asc') {
        result.sort((a, b) => a.seq - b.seq);
      } else if (orderBy?.seq === 'desc') {
        result.sort((a, b) => b.seq - a.seq);
      }

      if (typeof take === 'number') {
        result = result.slice(0, take);
      }

      return result.map((b) => ({ ...b }));
    },

    async findFirst({ where = {}, orderBy, select } = {}) {
      const list = await ballOps.findMany({ where, orderBy });
      const first = list[0] ?? null;
      if (!first || !select) return first;
      const out = {};
      for (const [k, v] of Object.entries(select)) {
        if (v && k in first) out[k] = first[k];
      }
      return out;
    },

    async update({ where, data }) {
      const idx = balls.findIndex((b) => b.id === where.id);
      if (idx === -1) {
        const err = new Error('Record not found');
        err.code = 'P2025';
        throw err;
      }
      balls[idx] = { ...balls[idx], ...data };
      return { ...balls[idx] };
    },

    async create({ data }) {
      const duplicate = balls.some(
        (b) => b.matchId === data.matchId && b.seq === data.seq
      );
      if (duplicate) {
        const err = new Error('Unique constraint failed on (matchId, seq)');
        err.code = 'P2002';
        throw err;
      }

      const record = {
        id: `ball-${ballIdCounter++}`,
        matchId: data.matchId,
        seq: data.seq,
        innings: data.innings,
        overNumber: data.overNumber,
        ballNumber: data.ballNumber,
        batsman: data.batsman,
        bowler: data.bowler,
        runs: data.runs ?? 0,
        extras: data.extras ?? 0,
        extraType: data.extraType ?? 'NONE',
        wickets: data.wickets ?? 0,
        wicketType: data.wicketType ?? null,
        dismissedBatsman: data.dismissedBatsman ?? null,
        isLegal: data.isLegal ?? true,
        commentary: data.commentary ?? null,
        createdAt: new Date(),
      };
      balls.push(record);
      return { ...record };
    },
  };

  const chatMessageOps = {
    async create({ data }) {
      const record = {
        id: `msg-${chatMessageIdCounter++}`,
        userId: data.userId,
        matchId: data.matchId,
        text: data.text,
        createdAt: data.createdAt ?? new Date(),
      };
      chatMessages.push(record);
      return { ...record };
    },

    async findMany({ where = {}, orderBy, take } = {}) {
      let result = chatMessages.filter((m) => {
        if (where.matchId !== undefined && m.matchId !== where.matchId) return false;
        return true;
      });

      if (orderBy?.createdAt === 'desc') {
        result = [...result].sort((a, b) => b.createdAt - a.createdAt);
      } else if (orderBy?.createdAt === 'asc') {
        result = [...result].sort((a, b) => a.createdAt - b.createdAt);
      }

      if (typeof take === 'number') {
        result = result.slice(0, take);
      }

      return result.map((m) => ({ ...m }));
    },
  };

  let txQueue = Promise.resolve();

  const db = {
    _matches: matches,
    _users: users,
    _predictions: predictions,
    _balls: balls,
    _chatMessages: chatMessages,
    user: userOps,
    match: matchOps,
    ball: ballOps,
    prediction: predictionOps,
    chatMessage: chatMessageOps,
    async $transaction(fn) {
      // Serialize transactions just like PostgreSQL row locking on Match.
      const run = txQueue.then(() =>
        fn({
          user: userOps,
          match: matchOps,
          ball: ballOps,
          prediction: predictionOps,
          chatMessage: chatMessageOps,
        })
      );
      txQueue = run.catch(() => {});
      return run;
    },
  };

  return db;
}
