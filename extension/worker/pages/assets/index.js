// Extension Backend Service for the First Chatter panel.
//
// It holds the Extension shared secret, stores one board per channel in KV, and pushes new boards to open panels
// over Twitch PubSub. The desktop app can never see the secret; it writes with a pairing code instead.

import { signToken, verifyToken } from './jwt.js';
import { MAX_ROWS, parseBoard } from './board.js';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PUBLISH_GAP_MS = 2000;

const encoder = new TextEncoder();

function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

function corsHeaders(request, env) {
  const origin = request.headers.get('origin');
  if (!origin) return {};
  const allowed = [`https://${env.EXTENSION_CLIENT_ID}.ext-twitch.tv`, 'http://localhost:5173', 'http://127.0.0.1:5173'];
  if (!allowed.includes(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    'access-control-allow-headers': 'content-type, authorization, x-extension-jwt',
    'access-control-max-age': '86400',
  };
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function hashCode(code) {
  return crypto.subtle.digest('SHA-256', encoder.encode(code.trim().toUpperCase())).then((digest) =>
    [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''),
  );
}

function validCode(code) {
  return typeof code === 'string' && code.length === 10 && [...code.toUpperCase()].every((c) => ALPHABET.includes(c));
}

async function readBoard(env, channel) {
  const raw = await env.PANEL_KV.get(`board:${channel}`);
  if (!raw) return null;
  try {
    const board = JSON.parse(raw);
    return { at: typeof board.at === 'number' ? board.at : null, rows: Array.isArray(board.rows) ? board.rows : [] };
  } catch {
    return null;
  }
}

async function publishToPubSub(env, channel, board) {
  const token = await signToken(
    {
      exp: Math.floor(Date.now() / 1000) + 60,
      // Scoped to the channel being published to; Twitch's PubSub JWT example uses the channel id here too.
      user_id: channel,
      role: 'external',
      channel_id: channel,
      pubsub_perms: { send: ['broadcast'] },
    },
    env.EXTENSION_SECRET,
  );
  const send = env.TWITCH_FETCH ?? fetch;
  const message = JSON.stringify({ kind: 'board', at: board.at, rows: board.rows });
  if (message.length > 4900) return;
  await send('https://api.twitch.tv/helix/extensions/pubsub', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'client-id': env.EXTENSION_CLIENT_ID, 'content-type': 'application/json' },
    body: JSON.stringify({ broadcaster_id: channel, target: ['broadcast'], message }),
  });
}

async function channelFromRequest(request, env) {
  const claims = await verifyToken(request.headers.get('x-extension-jwt'), env.EXTENSION_SECRET);
  return claims && typeof claims.channel_id === 'string' && claims.channel_id ? claims : null;
}

async function channelFromCode(request, env) {
  const header = request.headers.get('authorization') ?? '';
  const code = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!validCode(code)) return null;
  const hash = await hashCode(code);
  const raw = await env.PANEL_KV.get(`pair:${hash}`);
  if (!raw) return null;
  try {
    return { channel: JSON.parse(raw).channel, hash };
  } catch {
    return null;
  }
}

async function handleBoard(request, env) {
  const claims = await channelFromRequest(request, env);
  if (!claims) return json(401, { ok: false, error: 'missing or invalid extension token' });
  const channel = claims.channel_id;
  const linked = !!(await env.PANEL_KV.get(`channel:${channel}`));
  const board = await readBoard(env, channel);
  return json(200, { linked, at: board?.at ?? null, rows: board?.rows ?? [] }, { 'cache-control': 'private, no-store' });
}

async function handlePairState(request, env) {
  const claims = await channelFromRequest(request, env);
  if (!claims) return json(401, { ok: false, error: 'missing or invalid extension token' });
  if (claims.role !== 'broadcaster') return json(403, { ok: false, error: 'only the broadcaster can read the link state' });
  const paired = !!(await env.PANEL_KV.get(`channel:${claims.channel_id}`));
  return json(200, { paired });
}

async function handlePair(request, env) {
  const claims = await channelFromRequest(request, env);
  if (!claims) return json(401, { ok: false, error: 'missing or invalid extension token' });
  if (claims.role !== 'broadcaster') return json(403, { ok: false, error: 'only the broadcaster can pair' });
  const body = await readJson(request);
  const code = body?.code;
  if (!validCode(code)) return json(400, { ok: false, error: 'invalid pairing code' });
  const channel = claims.channel_id;
  const hash = await hashCode(code);
  const previous = await env.PANEL_KV.get(`channel:${channel}`);
  if (previous) {
    try {
      const old = JSON.parse(previous).hash;
      if (old) await env.PANEL_KV.delete(`pair:${old}`);
    } catch {
      // damaged record: replace it
    }
  }
  await env.PANEL_KV.put(`pair:${hash}`, JSON.stringify({ channel, at: Date.now() }));
  await env.PANEL_KV.put(`channel:${channel}`, JSON.stringify({ hash, at: Date.now() }));
  return new Response(null, { status: 204 });
}

async function handlePublish(request, env) {
  const paired = await channelFromCode(request, env);
  if (!paired) return json(401, { ok: false, error: 'pairing expired or wrong code' });
  const body = await readJson(request);
  const board = parseBoard(body);
  if (!board) return json(400, { ok: false, error: `a board has at most ${MAX_ROWS} valid rows` });
  if (body.dryRun === true) return json(200, { ok: true, channelId: paired.channel });
  const last = Number(await env.PANEL_KV.get(`rate:${paired.channel}`)) || 0;
  if (Date.now() - last < PUBLISH_GAP_MS) return json(429, { ok: false, error: 'slow down' });
  await env.PANEL_KV.put(`board:${paired.channel}`, JSON.stringify(board));
  await env.PANEL_KV.put(`rate:${paired.channel}`, String(Date.now()));
  try {
    await publishToPubSub(env, paired.channel, board);
  } catch {
    // The board is stored; the panel still gets it on its next read.
  }
  return json(200, { ok: true, channelId: paired.channel });
}

async function handleUnlink(request, env) {
  const paired = await channelFromCode(request, env);
  if (!paired) return json(401, { ok: false, error: 'pairing expired or wrong code' });
  await env.PANEL_KV.delete(`board:${paired.channel}`);
  await env.PANEL_KV.delete(`pair:${paired.hash}`);
  await env.PANEL_KV.delete(`channel:${paired.channel}`);
  await env.PANEL_KV.delete(`rate:${paired.channel}`);
  return new Response(null, { status: 204 });
}

async function handleUnpair(request, env) {
  const claims = await channelFromRequest(request, env);
  if (!claims) return json(401, { ok: false, error: 'missing or invalid extension token' });
  if (claims.role !== 'broadcaster') return json(403, { ok: false, error: 'only the broadcaster can unpair' });
  const channel = claims.channel_id;
  const previous = await env.PANEL_KV.get(`channel:${channel}`);
  if (previous) {
    try {
      const hash = JSON.parse(previous).hash;
      if (hash) await env.PANEL_KV.delete(`pair:${hash}`);
    } catch {
      // damaged record
    }
    await env.PANEL_KV.delete(`channel:${channel}`);
  }
  await env.PANEL_KV.delete(`board:${channel}`);
  await env.PANEL_KV.delete(`rate:${channel}`);
  return new Response(null, { status: 204 });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const respond = async () => {
      if (url.pathname === '/board' && request.method === 'GET') return handleBoard(request, env);
      if (url.pathname === '/board' && request.method === 'DELETE') return handleUnlink(request, env);
      if (url.pathname === '/pair' && request.method === 'GET') return handlePairState(request, env);
      if (url.pathname === '/pair' && request.method === 'POST') return handlePair(request, env);
      if (url.pathname === '/pair' && request.method === 'DELETE') return handleUnpair(request, env);
      if (url.pathname === '/publish' && request.method === 'POST') return handlePublish(request, env);
      return json(404, { ok: false, error: 'not found' });
    };
    const response = await respond();
    for (const [key, value] of Object.entries(cors)) {
      if (!response.headers.has(key)) response.headers.set(key, value);
    }
    return response;
  },
};
