/**
 * The LLM is an internal service: text in, JSON out. It never sends messages or
 * starts conversations. Only the Conversation Manager delivers anything.
 * If a test here fails, move the new code; don't widen the list to make it pass.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createGroq } from '../src/llm/groq.ts';

const SRC = new URL('../src/', import.meta.url);
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => ({ name: f, code: readFileSync(new URL(f, SRC), 'utf8') }));
const imports = (code: string) => [...code.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)].map((m) => m[1]);

test('only the analyser and the question chooser call the LLM', () => {
  const callers = files.filter((f) => !f.name.startsWith('llm/') && f.code.includes('completeJson')).map((f) => f.name);
  assert.deepEqual(callers.sort(), ['conversation/answer-analyser.ts', 'conversation/question-chooser.ts']);
});

test('the LLM layer and its callers cannot reach anything that sends, speaks or stores', () => {
  const allowed = new Set([
    'zod', 'node:timers/promises', './llm.ts', '../llm/llm.ts', './questions.ts', './question-bank.ts', './text.ts', './tone.ts',
  ]);
  const inside = files.filter((f) => f.name.startsWith('llm/') || f.code.includes('completeJson'));
  assert.ok(inside.length >= 4);
  for (const f of inside) for (const i of imports(f.code)) assert.ok(allowed.has(i), `${f.name} imports ${i}`);
});

test('only the Conversation Manager starts chats, stores messages, asks questions and speaks', () => {
  const rules: [RegExp, string[]][] = [
    [/INSERT INTO conversations/, ['conversation/conversation-manager.ts']],
    [/INSERT INTO messages/, ['conversation/conversation-manager.ts']],
    [/\b(openingQuestion|nextQuestion)\(/, ['conversation/conversation-manager.ts', 'conversation/question-selector.ts']],
    [/\.(speak|transcribe)\(/, ['conversation/conversation-manager.ts', 'conversation/routes.ts']], // routes only calls manager.speak
  ];
  for (const [pattern, allowed] of rules) {
    assert.deepEqual(files.filter((f) => pattern.test(f.code)).map((f) => f.name).sort(), allowed, String(pattern));
  }
  const routes = files.find((f) => f.name === 'conversation/routes.ts')!;
  for (const i of imports(routes.code)) assert.doesNotMatch(i, /llm|voice|selector|analyser/, `routes imports ${i}`);
});

test('seriousness and call recommendations are decided without the LLM', () => {
  for (const name of ['seriousness-evaluator', 'emergency-words', 'nudges']) {
    const file = files.find((f) => f.name === `conversation/${name}.ts`);
    assert.ok(file, name);
    for (const i of imports(file.code)) assert.doesNotMatch(i, /llm|voice|sms/, `${name} imports ${i}`);
  }
});

test('the voice layer only converts: it knows nothing about the LLM or conversations', () => {
  const voice = files.filter((f) => f.name.startsWith('voice/'));
  assert.ok(voice.length >= 2);
  for (const f of voice) for (const i of imports(f.code)) assert.equal(i, './voice.ts', `${f.name} imports ${i}`);
});

test('the provider is given no tools to act with', async () => {
  let sent: Record<string, unknown> = {};
  const llm = createGroq({
    apiKey: 'k',
    fetch: (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{}' } }] });
    }) as typeof fetch,
  });
  await llm.completeJson({ name: 'n', system: 's', user: 'u', schema: {} });
  for (const key of ['tools', 'tool_choice', 'functions']) assert.ok(!(key in sent), key);
});
