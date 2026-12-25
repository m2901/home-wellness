/**
 * Plays the sample conversations with the real LLM and compares the outcome.
 * Run it after changing a prompt or the model:  npm run check-live [-- part of a name]
 * It uses about 16 Groq requests, plus retries. A free account needs a few minutes, because
 * it waits whenever the per-minute limit is reached.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { createGroq } from '../src/llm/groq.ts';
import { LlmError, type Llm } from '../src/llm/llm.ts';
import { play, problems, samples } from '../samples/conversations.ts';

const apiKey = process.env.GROQ_API_KEY;
if (!apiKey) {
  console.error('Set GROQ_API_KEY in server/.env first (see .env.example).');
  process.exit(1);
}
const groq = createGroq({ apiKey, model: process.env.GROQ_MODEL });
let requests = 0;
const llm: Llm = {
  async completeJson(request) {
    for (let attempt = 1; ; attempt++) {
      try {
        requests++;
        return await groq.completeJson(request);
      } catch (err) {
        const wait = err instanceof LlmError ? err.retryAfterMs : undefined;
        if (wait === undefined || attempt === 5) throw err;
        if (wait > 90_000) {
          console.error(`\nGroq’s limit is used up. Try again in ${Math.ceil(wait / 60_000)} minutes.`);
          process.exit(1);
        }
        await sleep(wait + 500);
      }
    }
  },
};

const only = process.argv[2]?.toLowerCase();
const chosen = samples.filter((s) => !only || s.name.toLowerCase().includes(only));
let failed = 0;
for (const sample of chosen) {
  const result = await play(sample, llm);
  const wrong = problems(sample, result);
  if (wrong.length) failed++;
  console.log(`\n${wrong.length ? '✖' : '✔'} ${sample.name}`);
  result.questions.forEach((q, i) => {
    console.log(`    App: ${q}`);
    if (sample.turns[i]) console.log(`    ${sample.relationship}: ${sample.turns[i].say}`);
  });
  console.log(`    Level: ${result.level}. Facts: ${result.facts.join(' | ') || 'none'}`);
  for (const n of result.nudges) console.log(`    Tells the user: ${n.reason}`);
  for (const p of wrong) console.log(`    PROBLEM: ${p}`);
}
console.log(`\n${chosen.length - failed} of ${chosen.length} as expected, ${requests} requests.`);
process.exitCode = failed || !chosen.length ? 1 : 0;
