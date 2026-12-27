import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sound } from '../butler/sound.ts';

const note = { data: Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), mimeType: 'audio/mp4' };
const got = async (range?: string) => { const r = sound(range, note); return [r.status, r.headers.get('content-range'), [...new Uint8Array(await r.arrayBuffer())]]; };

test('voice notes can be fetched in parts, as iPhones do', async () => {
  assert.deepEqual(await got('bytes=0-1'), [206, 'bytes 0-1/10', [0, 1]]);
  assert.deepEqual(await got('bytes=7-'), [206, 'bytes 7-9/10', [7, 8, 9]]);
  assert.deepEqual(await got('bytes=8-99'), [206, 'bytes 8-9/10', [8, 9]]);
  assert.deepEqual(await got('bytes=-3'), [206, 'bytes 7-9/10', [7, 8, 9]]);
  assert.deepEqual(await got('bytes=10-'), [416, 'bytes */10', []]);
  for (const range of [undefined, 'bytes=-', 'lines=1-2']) assert.deepEqual(await got(range), [200, null, [...note.data]]);
});
