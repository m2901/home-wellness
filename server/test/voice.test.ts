import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spokenText, syncQuestions } from '../src/conversation/question-bank.ts';
import { openDb } from '../src/db.ts';
import { createSarvamStt, createSarvamTts } from '../src/voice/sarvam.ts';
import { VoiceError } from '../src/voice/voice.ts';

function sarvam(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const options = {
    apiKey: 'test-key',
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    }) as typeof fetch,
  };
  return { stt: createSarvamStt(options), tts: createSarvamTts(options), calls };
}
const audio = { data: new Uint8Array([1, 2, 3]), mimeType: 'audio/webm;codecs=opus' };

test('speech to text sends the recording and returns the words', async () => {
  const { stt, calls } = sarvam(200, { transcript: ' आज paneer बनाया। ' });
  assert.equal(await stt.transcribe(audio), 'आज paneer बनाया।');
  const form = calls[0].init.body as FormData;
  const file = form.get('file') as File;
  assert.deepEqual([file.type, file.name, file.size], ['audio/webm', 'answer.webm', 3]);
  assert.deepEqual([form.get('model'), form.get('mode')], ['saaras:v4', 'codemix']);
  assert.equal((calls[0].init.headers as any)['api-subscription-key'], 'test-key');
});

test('silence gives an empty transcript, not an error', async () => {
  assert.equal(await sarvam(200, { transcript: '' }).stt.transcribe(audio), '');
});

test('text to speech sends exactly the given text and decodes the audio', async () => {
  const { tts, calls } = sarvam(200, { audios: [Buffer.from('sound').toString('base64')] });
  const result = await tts.speak('पापा को पसंद आया?');
  assert.equal(Buffer.from(result.data).toString(), 'sound');
  assert.equal(JSON.parse(calls[0].init.body as string).text, 'पापा को पसंद आया?');
});

test('errors say whether to retry and never include private text', async () => {
  const cases: [number, unknown, boolean][] = [
    [403, 'test-key private', false], [402, {}, false], [400, 'private', false], [429, {}, true], [503, {}, true], [200, 'private', true], [200, {}, true],
  ];
  for (const [status, body, retryable] of cases) {
    const { stt, tts } = sarvam(status, body);
    for (const attempt of [stt.transcribe(audio), tts.speak('private')]) {
      await assert.rejects(attempt, (err: any) => {
        assert.ok(err instanceof VoiceError);
        assert.equal(err.retryable, retryable, String(status));
        assert.doesNotMatch(err.message, /private|test-key/);
        return true;
      });
    }
  }
});

test('a Hinglish question is spoken from its Hindi wording; an LLM-written one as it is', () => {
  const db = openDb(':memory:');
  syncQuestions(db);
  assert.equal(spokenText(db, { id: 'mother.father_enjoyed', text: 'Papa ko pasand aaya?' }), 'पापा को पसंद आया?');
  assert.equal(spokenText(db, { id: null, text: 'Match kaisa tha?' }), 'Match kaisa tha?');
});
