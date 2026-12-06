import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { signToken } from '../src/jwt.js';

const SECRET = Buffer.from('panel-test-secret').toString('base64');
const CLIENT = 'client123';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function kv() {
  const map = new Map();
  return {
    map,
    async get(key) { return map.has(key) ? map.get(key) : null; },
    async put(key, value) { map.set(key, value); },
    async delete(key) { map.delete(key); },
  };
}

function makeEnv() {
  return {
    PANEL_KV: kv(),
    EXTENSION_SECRET: SECRET,
    EXTENSION_CLIENT_ID: CLIENT,
    EXTENSION_OWNER_ID: '999',
    TWITCH_FETCH: async () => new Response(null, { status: 204 }),
  };
}

function token(claims = {}, secret = SECRET) {
  return signToken({ exp: Math.floor(Date.now() / 1000) + 60, ...claims }, secret);
}

const code = () => [...Array(10)].map((_, i) => ALPHABET[(i * 7 + 3) % ALPHABET.length]).join('');

function call(env, path, { method = 'GET', headers = {}, body } = {}) {
  return worker.fetch(new Request(`https://panel.test${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env, { waitUntil: () => {}, passThroughOnException: () => {} });
}

test('an unpaired channel reads an empty, unlinked board', async () => {
  const env = makeEnv();
  const res = await call(env, '/board', { headers: { 'x-extension-jwt': await token({ role: 'viewer', channel_id: '42' }) } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { linked: false, at: null, rows: [] });
});

test('a board without a valid JWT is refused', async () => {
  const env = makeEnv();
  assert.equal((await call(env, '/board')).status, 401);
  const wrong = await token({ role: 'viewer', channel_id: '42' }, Buffer.from('wrong').toString('base64'));
  assert.equal((await call(env, '/board', { headers: { 'x-extension-jwt': wrong } })).status, 401);
});

test('pair, publish and read back', async () => {
  const env = makeEnv();
  const pairing = code();
  assert.equal((await call(env, '/pair', { method: 'POST', headers: { 'x-extension-jwt': await token({ role: 'broadcaster', channel_id: '42' }) }, body: { code: pairing } })).status, 204);
  const published = await call(env, '/publish', { method: 'POST', headers: { authorization: `Bearer ${pairing}` }, body: { rows: [{ login: 'a', name: 'A', count: 2 }], at: 1234 } });
  assert.equal(published.status, 200);
  assert.equal((await published.json()).channelId, '42');
  const board = await call(env, '/board', { headers: { 'x-extension-jwt': await token({ role: 'viewer', channel_id: '42' }) } });
  assert.deepEqual(await board.json(), { linked: true, at: 1234, rows: [{ login: 'a', name: 'A', count: 2 }] });
});

test('re-pairing revokes the previous code', async () => {
  const env = makeEnv();
  const first = code();
  const second = first.replace(/^./, (c) => (c === 'A' ? 'B' : 'A'));
  const claims = { role: 'broadcaster', channel_id: '42' };
  await call(env, '/pair', { method: 'POST', headers: { 'x-extension-jwt': await token(claims) }, body: { code: first } });
  await call(env, '/pair', { method: 'POST', headers: { 'x-extension-jwt': await token(claims) }, body: { code: second } });
  assert.equal((await call(env, '/publish', { method: 'POST', headers: { authorization: `Bearer ${first}` }, body: { rows: [], at: 1 } })).status, 401);
  assert.equal((await call(env, '/publish', { method: 'POST', headers: { authorization: `Bearer ${second}` }, body: { rows: [], at: 2 } })).status, 200);
});

test('unlinking takes the board down', async () => {
  const env = makeEnv();
  const pairing = code();
  await call(env, '/pair', { method: 'POST', headers: { 'x-extension-jwt': await token({ role: 'broadcaster', channel_id: '42' }) }, body: { code: pairing } });
  await call(env, '/publish', { method: 'POST', headers: { authorization: `Bearer ${pairing}` }, body: { rows: [{ login: 'a', name: 'A', count: 1 }], at: 5 } });
  assert.equal((await call(env, '/board', { method: 'DELETE', headers: { authorization: `Bearer ${pairing}` } })).status, 204);
  assert.deepEqual(await (await call(env, '/board', { headers: { 'x-extension-jwt': await token({ role: 'viewer', channel_id: '42' }) } })).json(), { linked: false, at: null, rows: [] });
});

test('bad payloads are refused', async () => {
  const env = makeEnv();
  const pairing = code();
  await call(env, '/pair', { method: 'POST', headers: { 'x-extension-jwt': await token({ role: 'broadcaster', channel_id: '42' }) }, body: { code: pairing } });
  const publish = (body) => call(env, '/publish', { method: 'POST', headers: { authorization: `Bearer ${pairing}` }, body });
  assert.equal((await publish({ rows: Array.from({ length: 21 }, (_, i) => ({ login: `v${i}`, name: 'V', count: 1 })), at: 1 })).status, 400);
  assert.equal((await publish({ rows: [{ login: 'a', name: 'A', count: -1 }], at: 1 })).status, 400);
  assert.equal((await publish({ rows: [{ login: 'a', name: 'x'.repeat(41), count: 1 }], at: 1 })).status, 400);
});

test('a dry run reports the channel without writing', async () => {
  const env = makeEnv();
  const pairing = code();
  await call(env, '/pair', { method: 'POST', headers: { 'x-extension-jwt': await token({ role: 'broadcaster', channel_id: '42' }) }, body: { code: pairing } });
  const dry = await call(env, '/publish', { method: 'POST', headers: { authorization: `Bearer ${pairing}` }, body: { rows: [{ login: 'a', name: 'A', count: 3 }], at: 9, dryRun: true } });
  assert.equal((await dry.json()).channelId, '42');
  const board = await (await call(env, '/board', { headers: { 'x-extension-jwt': await token({ role: 'viewer', channel_id: '42' }) } })).json();
  assert.deepEqual(board.rows, []);
});

test('publishing is limited to one write per two seconds', async () => {
  const env = makeEnv();
  const pairing = code();
  await call(env, '/pair', { method: 'POST', headers: { 'x-extension-jwt': await token({ role: 'broadcaster', channel_id: '42' }) }, body: { code: pairing } });
  const publish = () => call(env, '/publish', { method: 'POST', headers: { authorization: `Bearer ${pairing}` }, body: { rows: [], at: Date.now() } });
  assert.equal((await publish()).status, 200);
  assert.equal((await publish()).status, 429);
});

test('the config view can read the link state', async () => {
  const env = makeEnv();
  const bearer = { 'x-extension-jwt': await token({ role: 'broadcaster', channel_id: '42' }) };
  assert.deepEqual(await (await call(env, '/pair', { headers: bearer })).json(), { paired: false });
  await call(env, '/pair', { method: 'POST', headers: bearer, body: { code: code() } });
  assert.deepEqual(await (await call(env, '/pair', { headers: bearer })).json(), { paired: true });
  const viewer = { 'x-extension-jwt': await token({ role: 'viewer', channel_id: '42' }) };
  assert.equal((await call(env, '/pair', { headers: viewer })).status, 403);
});

test('unpairing from Configure also removes the board', async () => {
  const env = makeEnv();
  const pairing = code();
  const bearer = { 'x-extension-jwt': await token({ role: 'broadcaster', channel_id: '42' }) };
  await call(env, '/pair', { method: 'POST', headers: bearer, body: { code: pairing } });
  await call(env, '/publish', { method: 'POST', headers: { authorization: `Bearer ${pairing}` }, body: { rows: [{ login: 'a', name: 'A', count: 1 }], at: 5 } });
  assert.equal((await call(env, '/pair', { method: 'DELETE', headers: bearer })).status, 204);
  assert.deepEqual(await (await call(env, '/board', { headers: bearer })).json(), { linked: false, at: null, rows: [] });
});
