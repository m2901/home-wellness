import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { z } from 'zod';
import { body, fail } from '../http.ts';
import { ConversationError, type ConversationManager } from './conversation-manager.ts';
import { pendingNudges, resolveNudge } from './nudges.ts';
import { LANGUAGES } from './question-bank.ts';

const language = z.enum(LANGUAGES, 'Choose hi or hi-Latn.');
const clientId = z.string().min(8, 'clientId is needed, so a retry is not saved twice.').max(100);

/** Needs a session: register after the login check. */
export function conversationRoutes(app: Hono<any>, db: DatabaseSync, manager: ConversationManager) {
  /** Turns the manager's errors into responses. */
  const run = async <T>(action: () => T | Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (err) {
      if (err instanceof ConversationError) return fail(err.status, err.message);
      throw err;
    }
  };
  const me = (c: any): string => c.get('user').id;

  // The family member's side: talking to a relative's agent.
  app.get('/chats', (c) => c.json({ chats: manager.chats(me(c)) }));
  app.get('/chats/:id/notice', async (c) => {
    const lang = language.catch('hi').parse(c.req.query('language'));
    return c.json(await run(() => manager.notice(me(c), c.req.param('id'), lang)));
  });
  app.post('/chats/:id/notice', async (c) => {
    const { version } = await body(c, z.object({ version: z.number().int() }));
    await run(() => manager.acceptNotice(me(c), c.req.param('id'), version));
    return c.json({ ok: true });
  });
  app.delete('/chats/:id/notice', async (c) => {
    await run(() => manager.stopSharing(me(c), c.req.param('id')));
    return c.json({ ok: true });
  });
  app.post('/chats/:id/start', async (c) => {
    const input = await body(c, z.object({ language }));
    return c.json(await run(() => manager.start(me(c), c.req.param('id'), input.language)));
  });
  app.get('/conversations/:id', async (c) => {
    const id = c.req.param('id');
    return c.json(await run(() => ({ ...manager.view(me(c), id), messages: manager.messages(me(c), id) })));
  });
  app.post('/conversations/:id/answers', async (c) => {
    const input = await body(c, z.object({ text: z.string(), clientId }));
    return c.json(await run(() => manager.answer(me(c), c.req.param('id'), input)));
  });
  // The recording is the request body; clientId goes in the query.
  app.post('/conversations/:id/voice-answers', async (c) => {
    const id = clientId.safeParse(c.req.query('clientId'));
    if (!id.success) return fail(400, 'clientId is needed, so a retry is not saved twice.');
    const mimeType = c.req.header('content-type') ?? '';
    if (!/^(audio|video)\//.test(mimeType)) return fail(400, 'Send the recording as audio.');
    if (Number(c.req.header('content-length') ?? 0) > 5_000_000) return fail(413, 'That recording is too large.');
    const data = new Uint8Array(await c.req.arrayBuffer());
    return c.json(await run(() => manager.answerByVoice(me(c), c.req.param('id'), { audio: { data, mimeType }, clientId: id.data })));
  });
  app.post('/conversations/:id/retry', async (c) => c.json(await run(() => manager.retry(me(c), c.req.param('id')))));
  app.get('/conversations/:id/messages/:messageId/audio', async (c) => {
    const audio = await run(() => manager.speak(me(c), c.req.param('id'), c.req.param('messageId')));
    return c.body(audio.data, 200, { 'Content-Type': audio.mimeType, 'Cache-Control': 'private, max-age=86400' });
  });

  // The user's side: news and call suggestions. No transcripts.
  app.get('/circle', (c) => c.json({ people: manager.circle(me(c)) }));
  app.get('/circle/:id', async (c) => c.json(await run(() => manager.updates(me(c), c.req.param('id')))));
  app.get('/call-suggestions', (c) => c.json({ suggestions: pendingNudges(db, me(c)) }));
  app.post('/call-suggestions/:id', async (c) => {
    const { status } = await body(c, z.object({ status: z.enum(['done', 'dismissed']) }));
    if (!resolveNudge(db, me(c), c.req.param('id'), status)) return fail(404, 'This suggestion is no longer open.');
    return c.json({ ok: true });
  });
}
