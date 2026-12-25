import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { z } from 'zod';
import type { ConversationManager } from './conversation/conversation-manager.ts';
import { saveRelationship } from './conversation/relationships.ts';
import { conversationRoutes } from './conversation/routes.ts';
import { body, fail } from './http.ts';
import type { SendSms } from './sms.ts';

const MINUTE = 60_000;
const CODE_TTL = 5 * MINUTE;
const RESEND_AFTER = 30_000;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_HOUR = 5;
const SESSION_TTL = 90 * 24 * 60 * MINUTE;

type User = { id: string; phone: string; name: string | null };
type Member = {
  id: string;
  home_id: string;
  phone: string;
  name: string;
  relationship: string | null;
  category: string | null;
  status: 'pending' | 'accepted' | 'rejected';
  invited_by: string | null;
  birthday: string | null;
  anniversary: string | null;
};

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

const phone = z.string().transform((raw, ctx) => {
  const parsed = parsePhoneNumberFromString(raw);
  if (!parsed?.isValid()) {
    ctx.addIssue({ code: 'custom', message: 'Enter a valid phone number with its country code.' });
    return z.NEVER;
  }
  return parsed.number as string;
});

const name = (label: string) =>
  z.string().trim().min(1, `Enter ${label}.`).max(60, 'Use 60 characters or fewer.');

const date = z.string().refine((value) => {
  const match = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1] ?? 2000); // 2000 is a leap year, so 02-29 is allowed
  const [month, day] = [Number(match[2]), Number(match[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return false;
  // One day of slack so "today" works in every time zone.
  return !match[1] || (year >= 1900 && d.getTime() <= Date.now() + 24 * 60 * MINUTE);
}, 'Enter a real date that is not in the future.');

// 'Sibling' is kept for people added before Brother and Sister existed.
export const Relationship = z.enum([
  'Father', 'Mother', 'Brother', 'Sister', 'Sibling', 'Spouse', 'Child', 'Grandparent', 'Relative', 'Friend', 'Other',
]);

export function createApp(opts: { db: DatabaseSync; sendSms: SendSms; exposeCodes: boolean; conversations?: ConversationManager }) {
  const { db, sendSms, exposeCodes } = opts;
  const app = new Hono<{ Variables: { user: User } }>();

  const get = <T>(sql: string, ...args: (string | number | null)[]) =>
    db.prepare(sql).get(...args) as T | undefined;
  const all = <T>(sql: string, ...args: (string | number | null)[]) =>
    db.prepare(sql).all(...args) as T[];
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);

  app.use(cors());
  app.onError((err, c) => {
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: 'Something went wrong. Please try again.' }, 500);
  });
  app.notFound((c) => c.json({ error: 'Not found.' }, 404));
  app.get('/health', (c) => c.json({ ok: true }));

  // --- Login ---------------------------------------------------------------

  app.post('/auth/code', async (c) => {
    const input = await body(c, z.object({ phone }));
    const now = Date.now();
    const last = get<{ sent_at: number; window_start: number; window_count: number }>(
      'SELECT sent_at, window_start, window_count FROM login_codes WHERE phone = ?', input.phone);
    if (last && now - last.sent_at < RESEND_AFTER) {
      fail(429, 'Please wait 30 seconds before asking for another code.');
    }
    const sameWindow = last && now - last.window_start < 60 * MINUTE;
    if (sameWindow && last.window_count >= MAX_SENDS_PER_HOUR) {
      fail(429, 'Too many codes requested. Try again in an hour.');
    }

    const code = String(randomInt(1_000_000)).padStart(6, '0');
    run(
      `INSERT OR REPLACE INTO login_codes
         (phone, code_hash, expires_at, attempts, sent_at, window_start, window_count)
       VALUES (?, ?, ?, 0, ?, ?, ?)`,
      input.phone, sha256(input.phone + code), now + CODE_TTL, now,
      sameWindow ? last.window_start : now, sameWindow ? last.window_count + 1 : 1);
    try {
      await sendSms(input.phone, `Your Home code is ${code}. It expires in 5 minutes.`);
    } catch (err) {
      console.error(err);
      fail(502, 'We could not send the code. Please try again.');
    }
    return c.json({ phone: input.phone, ...(exposeCodes && { devCode: code }) });
  });

  app.post('/auth/verify', async (c) => {
    const input = await body(c, z.object({ phone, code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.') }));
    const row = get<{ code_hash: string; expires_at: number; attempts: number }>(
      'SELECT code_hash, expires_at, attempts FROM login_codes WHERE phone = ?', input.phone);
    if (!row || row.expires_at < Date.now() || row.attempts >= MAX_ATTEMPTS) {
      return fail(400, 'That code has expired. Ask for a new one.');
    }
    if (row.code_hash !== sha256(input.phone + input.code)) {
      run('UPDATE login_codes SET attempts = attempts + 1 WHERE phone = ?', input.phone);
      fail(400, 'That code is not right. Check it and try again.');
    }
    // Expire rather than delete, so the hourly send limit still applies.
    run('UPDATE login_codes SET expires_at = 0 WHERE phone = ?', input.phone);

    run('INSERT OR IGNORE INTO users (id, phone, created_at) VALUES (?, ?, ?)', randomUUID(), input.phone, Date.now());
    const user = get<User>('SELECT id, phone, name FROM users WHERE phone = ?', input.phone)!;
    const token = randomBytes(32).toString('base64url');
    run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
      sha256(token), user.id, Date.now() + SESSION_TTL);
    return c.json({ token, user });
  });

  // --- Everything below needs a session --------------------------------------

  app.use('*', async (c, next) => {
    const token = c.req.header('Authorization')?.replace(/^Bearer /, '') ?? '';
    const user = get<User>(
      `SELECT u.id, u.phone, u.name FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`, sha256(token), Date.now());
    if (!user) return fail(401, 'Please log in again.');
    c.set('user', user);
    await next();
  });

  app.post('/auth/logout', (c) => {
    run('DELETE FROM sessions WHERE token_hash = ?', sha256(c.req.header('Authorization')!.replace(/^Bearer /, '')));
    return c.json({ ok: true });
  });

  app.get('/me', (c) => c.json({ user: c.get('user') }));

  app.patch('/me', async (c) => {
    const input = await body(c, z.object({ name: name('your name') }));
    const user = c.get('user');
    run('UPDATE users SET name = ? WHERE id = ?', input.name, user.id);
    // How a person calls themselves replaces what the inviter typed.
    run(`UPDATE members SET name = ? WHERE phone = ? AND status = 'accepted'`, input.name, user.phone);
    return c.json({ user: { ...user, name: input.name } });
  });

  // --- Homes -----------------------------------------------------------------

  /** Loads a Home only if the user is an accepted member; otherwise it looks missing. */
  function homeFor(user: User, homeId: string) {
    return get<{ id: string; name: string; owner_id: string }>(
      `SELECT h.id, h.name, h.owner_id FROM homes h JOIN members m ON m.home_id = h.id
       WHERE h.id = ? AND m.phone = ? AND m.status = 'accepted'`, homeId, user.phone)
      ?? fail(404, 'Home not found.');
  }

  const canEdit = (user: User, home: { owner_id: string }, m: Member) =>
    home.owner_id === user.id || m.invited_by === user.id || m.phone === user.phone;

  function present(m: Member, user: User, home: { owner_id: string }) {
    const inviter = m.invited_by
      ? get<{ name: string | null }>('SELECT name FROM users WHERE id = ?', m.invited_by)?.name ?? null
      : null;
    return {
      id: m.id,
      name: m.name,
      phone: m.phone,
      relationship: m.relationship,
      category: m.category,
      status: m.status,
      birthday: m.birthday,
      anniversary: m.anniversary,
      isYou: m.phone === user.phone,
      invitedByYou: m.invited_by === user.id,
      invitedByName: inviter,
      canEdit: canEdit(user, home, m),
    };
  }

  app.get('/homes', (c) =>
    c.json({
      homes: all(
        `SELECT h.id, h.name, h.owner_id = ? AS isOwner,
           (SELECT count(*) FROM members WHERE home_id = h.id AND status = 'accepted') AS memberCount
         FROM homes h JOIN members m ON m.home_id = h.id
         WHERE m.phone = ? AND m.status = 'accepted' ORDER BY h.created_at`,
        c.get('user').id, c.get('user').phone),
    }));

  app.post('/homes', async (c) => {
    const input = await body(c, z.object({ name: name('a name for the Home') }));
    const user = c.get('user');
    const id = randomUUID();
    const now = Date.now();
    db.exec('BEGIN');
    try {
      run('INSERT INTO homes (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)', id, input.name, user.id, now);
      run(`INSERT INTO members (id, home_id, phone, name, status, created_at) VALUES (?, ?, ?, ?, 'accepted', ?)`,
        randomUUID(), id, user.phone, user.name ?? 'You', now);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return c.json({ home: { id, name: input.name } }, 201);
  });

  app.get('/homes/:id', (c) => {
    const user = c.get('user');
    const home = homeFor(user, c.req.param('id'));
    const members = all<Member>('SELECT * FROM members WHERE home_id = ? ORDER BY created_at', home.id);
    return c.json({ home: { id: home.id, name: home.name }, members: members.map((m) => present(m, user, home)) });
  });

  // --- People and invitations --------------------------------------------------

  app.post('/homes/:id/members', async (c) => {
    const user = c.get('user');
    const home = homeFor(user, c.req.param('id'));
    const input = await body(c, z.object({
      name: name('their name'),
      phone,
      relationship: Relationship,
      category: z.enum(['Family', 'Friends']),
    }));
    const existing = get<Member>('SELECT * FROM members WHERE home_id = ? AND phone = ?', home.id, input.phone);
    if (existing?.status === 'accepted') fail(409, 'This person is already in the Home.');
    if (existing?.status === 'pending') fail(409, 'This person already has an invitation to this Home.');

    const id = existing?.id ?? randomUUID();
    if (existing) {
      // They declined before: a new invitation reopens the same row.
      run(`UPDATE members SET name = ?, relationship = ?, category = ?, invited_by = ?, status = 'pending' WHERE id = ?`,
        input.name, input.relationship, input.category, user.id, id);
    } else {
      run(`INSERT INTO members (id, home_id, phone, name, relationship, category, status, invited_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
        id, home.id, input.phone, input.name, input.relationship, input.category, user.id, Date.now());
    }
    // The invitation is already waiting in the app, so a failed text is not fatal.
    const smsSent = await sendSms(input.phone,
      `${user.name ?? 'Someone'} invited you to "${home.name}" on Home. Log in with this number to reply.`)
      .then(() => true, (err) => (console.error(err), false));
    const member = get<Member>('SELECT * FROM members WHERE id = ?', id)!;
    return c.json({ member: present(member, user, home), smsSent }, 201);
  });

  app.patch('/homes/:id/members/:memberId', async (c) => {
    const user = c.get('user');
    const home = homeFor(user, c.req.param('id'));
    const member = get<Member>('SELECT * FROM members WHERE id = ? AND home_id = ?', c.req.param('memberId'), home.id)
      ?? fail(404, 'Person not found.');
    if (!canEdit(user, home, member)) fail(403, 'Only they, the person who added them, or the Home owner can edit this.');
    const input = await body(c, z.object({ birthday: date.nullable(), anniversary: date.nullable() }));
    run('UPDATE members SET birthday = ?, anniversary = ? WHERE id = ?', input.birthday, input.anniversary, member.id);
    return c.json({ member: present({ ...member, ...input }, user, home) });
  });

  app.get('/invitations', (c) =>
    c.json({
      invitations: all(
        `SELECT m.id, h.name AS homeName, u.name AS invitedByName, u.phone AS invitedByPhone
         FROM members m JOIN homes h ON h.id = m.home_id JOIN users u ON u.id = m.invited_by
         WHERE m.phone = ? AND m.status = 'pending' ORDER BY m.created_at DESC`, c.get('user').phone),
    }));

  app.post('/invitations/:id/respond', async (c) => {
    const user = c.get('user');
    const { accept } = await body(c, z.object({ accept: z.boolean() }));
    const invite = get<Member>(`SELECT * FROM members WHERE id = ? AND phone = ? AND status = 'pending'`,
      c.req.param('id'), user.phone) ?? fail(404, 'This invitation is no longer open.');
    db.exec('BEGIN');
    try {
      run('UPDATE members SET status = ?, name = ? WHERE id = ?',
        accept ? 'accepted' : 'rejected', accept ? user.name ?? invite.name : invite.name, invite.id);
      if (accept && invite.invited_by && invite.relationship && invite.category) {
        saveRelationship(db, {
          userId: invite.invited_by, familyMemberId: user.id, type: invite.relationship, category: invite.category,
        });
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return c.json({ homeId: accept ? invite.home_id : null });
  });

  if (opts.conversations) conversationRoutes(app, db, opts.conversations);

  return app;
}
