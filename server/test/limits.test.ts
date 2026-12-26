import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { test } from 'node:test';
import { createGuests } from '../butler/guests.ts';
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

    // Papa on his own phone
    const from = (cookie: string) => ({ cookie, origin: 'https://aarohi.test' });
    const post = (path: string, cookie: string, body: object) => ask(path, from(cookie), JSON.stringify(body));
    const made = await post('/api/guest-link', one, { to: 'suresh', mine: 'Asha', theirs: 'Mohan', lang: 'en' });
    const { token } = JSON.parse(made.text);
    assert.equal((await ask('/guest/')).status, 200);
    assert.equal((await ask('/guest/api/state')).status, 403);
    assert.match((await post('/guest/api/look', '', { token })).text, /Mohan, Asha invites you/);
    assert.equal((await post('/guest/api/join', '', { token: 'wrong' })).status, 403);
    const joined = await post('/guest/api/join', '', { token });
    assert.match(joined.cookie, /Path=\/guest; HttpOnly; Secure; SameSite=Lax/);
    const papa = joined.cookie.split(';')[0];
    assert.equal((await post('/guest/api/join', '', { token })).status, 403, 'a link works once');
    const seen = JSON.parse((await ask('/guest/api/state?for=madhav,seema&as=madhav', { cookie: papa })).text);
    assert.deepEqual([Object.keys(seen.views), seen.people, seen.story], [['suresh'], [], []], 'only his own side');
    assert.equal(seen.views.suresh.me.birthday, null, 'the pretend birthday is gone');
    for (const action of ['reset', 'nextDay', 'demo', 'use', 'login', 'invite', 'fillIn']) assert.equal((await post(`/guest/api/do/${action}`, papa, {})).status, 404, action);
    assert.equal((await post('/guest/api/guest-link', papa, { to: 'seema', mine: 'a', theirs: 'b' })).status, 404);
    assert.equal((await post('/guest/api/do/lang', papa, { as: 'madhav', lang: 'hi' })).status, 200);
    const mine = JSON.parse((await ask('/api/state?for=madhav,suresh', { cookie: one })).text);
    assert.deepEqual([Object.keys(mine.views), mine.away, mine.views.madhav.me.lang], [['madhav'], ['suresh'], 'en'], 'the page can’t see his side, and he changed only his own language');
    assert.equal((await post('/api/do/lang', one, { as: 'suresh', lang: 'en' })).status, 400);
    assert.equal((await post('/api/do/lang', one, { as: ['suresh'], lang: 'en' })).status, 400);
    assert.equal((await ask('/api/speak/x?as=suresh', { cookie: one })).status, 400);
    assert.equal((await post('/api/guest-link', one, { to: 'suresh', mine: 'a', theirs: 'b', lang: 'en' })).status, 400, 'no second way in');
    assert.equal((await ask('/api/state', { cookie: papa })).status, 400, 'his cookie opens nothing else');
    assert.equal((await post('/api/do/reset', one, {})).status, 200);
    assert.equal((await ask('/guest/api/state', { cookie: papa })).status, 403, 'it ends when the visitor starts over');
  } finally {
    server.kill();
  }
});

test('a private link works once, a new one replaces an unused one, and all end together', () => {
  const g = createGuests();
  const old = g.link('r', 'suresh')!;
  const token = g.link('r', 'suresh')!;
  assert.equal(g.join(old), null);
  const session = g.join(token)!;
  assert.equal(g.join(token), null);
  assert.deepEqual([g.who(session), g.away('r'), g.away('other')], [{ room: 'r', person: 'suresh' }, ['suresh'], []]);
  assert.equal(g.link('r', 'suresh'), null);
  g.end('r');
  assert.deepEqual([g.who(session), g.look(token)], [null, null]);
});

test('an open room can be looked up without opening a new one', () => {
  let now = 0;
  const closed: string[] = [];
  const rooms = createRooms({ max: 2, idleMs: 100, replaceMs: 50, now: () => now, open: (id) => id, close: (_, id) => closed.push(id) });
  assert.equal(rooms.peek('a'), null);
  rooms.get('a');
  now = 90;
  assert.equal(rooms.peek('a'), 'a');
  now = 180;
  assert.equal(rooms.peek('a'), 'a', 'looking counts as use');
  now = 300;
  assert.deepEqual([rooms.peek('a'), closed, rooms.size()], [null, ['a'], 0]);
});
