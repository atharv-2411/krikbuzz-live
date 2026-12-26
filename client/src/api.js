const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');

async function requestJson(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.details = data.details;
    throw err;
  }

  return data;
}

export function buildWsUrl(matchId, since = 0) {
  const configured = import.meta.env.VITE_WS_URL;
  if (configured) {
    const url = new URL(configured);
    url.searchParams.set('matchId', matchId);
    url.searchParams.set('since', String(since));
    return url.toString();
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(
    matchId
  )}&since=${encodeURIComponent(String(since))}`;
}

export const api = {
  signup: (payload) => requestJson('/auth/signup', { method: 'POST', body: payload }),
  login: (payload) => requestJson('/auth/login', { method: 'POST', body: payload }),
  me: (token) => requestJson('/auth/me', { token }),
  getScoreboard: (matchId = 'demo') => requestJson(`/matches/${matchId}/scoreboard`),
  getLeaderboard: (matchId = 'demo') => requestJson(`/matches/${matchId}/leaderboard`),
  getMyPredictions: (matchId = 'demo', token) =>
    requestJson(`/matches/${matchId}/predictions/me`, { token }),
  submitPrediction: (matchId = 'demo', payload, token) =>
    requestJson(`/matches/${matchId}/predictions`, {
      method: 'POST',
      token,
      body: payload,
    }),
  getChatHistory: (matchId = 'demo', token) =>
    requestJson(`/matches/${matchId}/chat`, { token }),
  sendChatMessage: (matchId = 'demo', text, token) =>
    requestJson(`/matches/${matchId}/chat`, {
      method: 'POST',
      token,
      body: { text },
    }),
  askMatch: (matchId = 'demo', question, token) =>
    requestJson(`/matches/${matchId}/ask`, {
      method: 'POST',
      token,
      body: { question },
    }),
  getBalls: (matchId = 'demo', since = 0) =>
    requestJson(`/matches/${matchId}/balls?since=${since}`),
};
