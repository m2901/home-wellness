import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';

const ASHA = '+14155550101';
const BEN = '+14155550102';
const CAL = '+14155550103';

function setup() {
  const app = createApp({ db: openDb(':memory:'), sendSms: async () => {}, exposeCodes: true });
  const call = async (method: string, path: string, token?: string, json?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: json === undefined ? undefined : JSON.stringify(json),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const login = async (phone: string, name: string): Promise<string> => {
    const { body } = await call('POST', '/auth/code', undefined, { phone });
    const res = await call('POST', '/auth/verify', undefined, { phone, code: body.devCode });
    await call('PATCH', '/me', res.body.token, { name });
    return res.body.token;
  };
  const invite = (homeId: string, token: string, phone: string, name = 'Friend') =>
    call('POST', `/homes/${homeId}/members`, token, { name, phone, relationship: 'Friend', category: 'Friends' });
  const createHome = async (token: string, name = 'Our Home'): Promise<string> =>
    (await call('POST', '/homes', token, { name })).body.home.id;
  return { call, login, invite, createHome };
}

test('full flow: login, create, invite, dates, accept', async () => {
  const { call, login, invite, createHome } = setup();
  const asha = await login(ASHA, 'Asha');
  const home = await createHome(asha);

  const added = await invite(home, asha, '+1 (415) 555-0102', 'Benny');
  assert.equal(added.status, 201);
  assert.equal(added.body.member.phone, BEN);
  assert.equal(added.body.member.status, 'pending');
  const saved = await call('PATCH', `/homes/${home}/members/${added.body.member.id}`, asha,
    { birthday: '1960-02-29', anniversary: '06-14' });
  assert.equal(saved.status, 200);

  // Ben had no account when invited; the invitation is waiting at first login.
  const ben = await login(BEN, 'Ben');
  assert.equal((await call('GET', `/homes/${home}`, ben)).status, 404);
  const { invitations } = (await call('GET', '/invitations', ben)).body;
  assert.equal(invitations.length, 1);
  assert.equal(invitations[0].invitedByName, 'Asha');
  assert.equal((await call('POST', `/invitations/${invitations[0].id}/respond`, ben, { accept: true })).body.homeId, home);

  const { members } = (await call('GET', `/homes/${home}`, ben)).body;
  assert.deepEqual(members.map((m: any) => [m.name, m.status]), [['Asha', 'accepted'], ['Ben', 'accepted']]);
  assert.equal(members[1].birthday, '1960-02-29');
  assert.equal(members[1].anniversary, '06-14');
});

test('a user can own several Homes and join others', async () => {
  const { call, login, invite, createHome } = setup();
  const asha = await login(ASHA, 'Asha');
  const ben = await login(BEN, 'Ben');
  await createHome(ben, 'Flat');
  await createHome(ben, 'Parents');
  await invite(await createHome(asha, 'Asha home'), asha, BEN);
  const id = (await call('GET', '/invitations', ben)).body.invitations[0].id;
  await call('POST', `/invitations/${id}/respond`, ben, { accept: true });
  const { homes } = (await call('GET', '/homes', ben)).body;
  assert.deepEqual(homes.map((h: any) => [h.name, h.isOwner, h.memberCount]).sort(),
    [['Asha home', 0, 2], ['Flat', 1, 1], ['Parents', 1, 1]]);
});

test('rejecting keeps the Home closed, and the person can be invited again', async () => {
  const { call, login, invite, createHome } = setup();
  const asha = await login(ASHA, 'Asha');
  const ben = await login(BEN, 'Ben');
  const home = await createHome(asha);
  const { member } = (await invite(home, asha, BEN)).body;
  assert.equal((await call('POST', `/invitations/${member.id}/respond`, ben, { accept: false })).status, 200);
  assert.equal((await call('GET', `/homes/${home}`, ben)).status, 404);
  assert.equal((await call('POST', `/invitations/${member.id}/respond`, ben, { accept: true })).status, 404);
  assert.equal((await invite(home, asha, BEN)).status, 201);
  assert.equal((await call('GET', '/invitations', ben)).body.invitations.length, 1);
});

test('outsiders cannot read, invite, or answer for someone else', async () => {
  const { call, login, invite, createHome } = setup();
  const asha = await login(ASHA, 'Asha');
  const cal = await login(CAL, 'Cal');
  const home = await createHome(asha);
  const { member } = (await invite(home, asha, BEN)).body;
  assert.equal((await call('GET', `/homes/${home}`)).status, 401);
  assert.equal((await call('GET', `/homes/${home}`, cal)).status, 404);
  assert.equal((await invite(home, cal, CAL)).status, 404);
  assert.equal((await call('POST', `/invitations/${member.id}/respond`, cal, { accept: true })).status, 404);
});

test('a member cannot edit dates of someone they did not add', async () => {
  const { call, login, invite, createHome } = setup();
  const asha = await login(ASHA, 'Asha');
  const ben = await login(BEN, 'Ben');
  const home = await createHome(asha);
  const benId = (await invite(home, asha, BEN)).body.member.id;
  const calId = (await invite(home, asha, CAL)).body.member.id;
  await call('POST', `/invitations/${benId}/respond`, ben, { accept: true });
  const dates = { birthday: '01-01', anniversary: null };
  assert.equal((await call('PATCH', `/homes/${home}/members/${calId}`, ben, dates)).status, 403);
  assert.equal((await call('PATCH', `/homes/${home}/members/${benId}`, ben, dates)).status, 200);
});

test('rejects bad input and duplicate invitations', async () => {
  const { call, login, invite, createHome } = setup();
  const asha = await login(ASHA, 'Asha');
  const home = await createHome(asha);
  const { member } = (await invite(home, asha, BEN)).body;
  assert.equal((await invite(home, asha, BEN)).status, 409);
  assert.equal((await invite(home, asha, ASHA)).status, 409);
  assert.equal((await invite(home, asha, '12345')).status, 400);
  assert.equal((await call('POST', '/homes', asha, { name: '  ' })).status, 400);
  for (const birthday of ['2023-02-29', '13-01', '2999-01-01', '1/2/1990']) {
    const res = await call('PATCH', `/homes/${home}/members/${member.id}`, asha, { birthday, anniversary: null });
    assert.equal(res.status, 400, birthday);
  }
});

test('more than 10 people can be added', async () => {
  const { call, login, invite, createHome } = setup();
  const asha = await login(ASHA, 'Asha');
  const home = await createHome(asha);
  for (let i = 10; i < 22; i++) assert.equal((await invite(home, asha, `+141555501${i}`)).status, 201);
  assert.equal((await call('GET', `/homes/${home}`, asha)).body.members.length, 13);
});

test('login codes: single use, locked after 5 wrong tries, rate limited, expiring', async (t: TestContext) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { call } = setup();
  const send = () => call('POST', '/auth/code', undefined, { phone: ASHA });
  const verify = (code: string) => call('POST', '/auth/verify', undefined, { phone: ASHA, code });
  const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

  const first = (await send()).body.devCode;
  assert.equal((await send()).status, 429);
  assert.equal((await verify(first)).status, 200);
  assert.equal((await verify(first)).status, 400);

  t.mock.timers.tick(31_000);
  const second = (await send()).body.devCode;
  for (let i = 0; i < 5; i++) assert.equal((await verify(wrong(second))).status, 400);
  assert.equal((await verify(second)).status, 400);

  t.mock.timers.tick(31_000);
  const third = (await send()).body.devCode;
  t.mock.timers.tick(5 * 60_000 + 1);
  assert.equal((await verify(third)).status, 400);

  for (let i = 0; i < 2; i++) { assert.equal((await send()).status, 200); t.mock.timers.tick(31_000); }
  assert.equal((await send()).status, 429);
});

test('logging out ends the session', async () => {
  const { call, login } = setup();
  const asha = await login(ASHA, 'Asha');
  await call('POST', '/auth/logout', asha);
  assert.equal((await call('GET', '/me', asha)).status, 401);
});
