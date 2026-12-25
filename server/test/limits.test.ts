import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { test } from 'node:test';
import { createBudget, createRooms, trim } from '../butler/limits.ts';

test('paid requests stop at the visitor’s limit, at everyone’s limit, and start again the next day', () => {
  let day = '2026-12-25';
  const budget = createBudget({ visitor: 2, day: 3, visitorFiles: 1, dayFiles: 5 }, () => day);
  const [a, b] = [budget.visitor(), budget.visitor()];
  assert.deepEqual([a.spend(), a.spend(), a.spend()], [true, true, false]);
  assert.deepEqual([b.spendFile(), b.spendFile(), b.left()], [true, false, false]);
  day = '2026-12-26';
  assert.deepEqual([a.left(), b.left()], [false, true]);
});

test('rooms are separate, forgotten when idle, and never taken from someone using theirs', () => {
  let now = 0;
  const closed: number[] = [];
  let n = 0;
  const rooms = createRooms({ max: 2, idleMs: 100, replaceMs: 50, now: () => now, open: () => ++n, close: (r) => closed.push(r) });
  assert.deepEqual([rooms.get('a'), rooms.get('b'), rooms.get('a')], [1, 2, 1]);
  assert.equal(rooms.get('c'), null);
  now = 60;
  assert.equal(rooms.get('b'), 2);
  assert.equal(rooms.get('c'), 3);
  assert.deepEqual(closed, [1]);
  now = 500;
  assert.equal(rooms.get('b'), 4);
  assert.equal(rooms.size(), 1);
});

test('a cache keeps its newest entries', () => {
  const m = new Map([['1', 1], ['2', 2], ['3', 3]]);
  trim(m, 2);
  assert.deepEqual([...m.keys()], ['2', '3']);
});

test('on a public address, visitors can’t see each other, and other sites are refused', { timeout: 20_000 }, async () => {
  const PORT = 4397;
  const server = spawn(process.execPath, ['butler/server.ts'], { cwd: new URL('..', import.meta.url).pathname, env: { PATH: process.env.PATH, PORT: String(PORT), RENDER_EXTERNAL_HOSTNAME: 'aarohi.test', BUTLER_FREE: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise((go, no) => { server.stdout.once('data', go); server.once('exit', () => no(new Error('It didn’t start.'))); });
    const ask = (path: string, headers: Record<string, string> = {}, body?: string) => new Promise<{ status: number; cookie: string; text: string }>((go, no) => {
      const req = request({ port: PORT, host: '127.0.0.1', path, method: body === undefined ? 'GET' : 'POST', headers: { host: 'aarohi.test', 'content-type': 'application/json', ...headers } }, (res) => {
        let text = '';
        res.on('data', (d) => { text += d; });
        res.on('end', () => go({ status: res.statusCode!, cookie: res.headers['set-cookie']?.[0] ?? '', text }));
      });
      req.on('error', no);
      req.end(body);
    });
    assert.equal((await ask('/healthz', { host: 'anything' })).status, 200);
    assert.equal((await ask('/', { host: 'evil.test' })).status, 403);
    assert.equal((await ask('/api/state')).status, 400);
    const [one, two] = (await Promise.all([ask('/'), ask('/')])).map((r) => { assert.match(r.cookie, /HttpOnly; Secure; SameSite=Lax/); return r.cookie.split(';')[0]; });
    assert.notEqual(one, two);
    assert.equal((await ask('/api/do/fillIn', { cookie: one, origin: 'https://evil.test' }, '{}')).status, 403);
    assert.equal((await ask('/api/do/fillIn', { cookie: one, origin: 'https://aarohi.test' }, '{}')).status, 200);
    const homes = async (cookie: string) => JSON.parse((await ask('/api/state?for=madhav', { cookie })).text).views.madhav.homes.length;
    assert.deepEqual([await homes(one), await homes(two)], [1, 0]);
    assert.equal((await ask('/api/do/chat', { cookie: one }, 'x'.repeat(200_000))).status, 413);
  } finally {
    server.kill();
  }
});
