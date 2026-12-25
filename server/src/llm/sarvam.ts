import { LlmError, type Llm } from './llm.ts';

const API = 'https://api.sarvam.ai/v2';
type Options = { apiKey: string; timeoutMs?: number; fetch?: typeof fetch };

async function post(path: string, body: unknown, opts: Options): Promise<any> {
  let res: Response;
  let text: string;
  try {
    res = await (opts.fetch ?? fetch)(path.startsWith('https:') ? path : API + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-subscription-key': opts.apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
    text = await res.text();
  } catch (err) {
    throw new LlmError(`Sarvam ${err instanceof Error && err.name === 'TimeoutError' ? 'timed out' : 'could not be reached'}`, { retryable: true });
  }
  if (!res.ok) {
    const seconds = Number(res.headers.get('retry-after') || NaN);
    throw new LlmError(`Sarvam returned ${res.status}`, {
      retryable: res.status === 429 || res.status >= 500, retryAfterMs: Number.isFinite(seconds) ? seconds * 1000 : undefined,
    });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw unreadable();
  }
}
const unreadable = () => new LlmError('Sarvam sent an incomplete or unreadable reply', { retryable: true });

/** Sarvam Translate, in everyday words. English words people really use stay in English. */
export function createSarvamTranslate(opts: Options) {
  return async (text: string, from: string, to: string): Promise<string> => {
    const ask = () => post('https://api.sarvam.ai/translate', {
      input: text, source_language_code: from, target_language_code: to, model: 'mayura:v1', mode: 'modern-colloquial', speaker_gender: 'Female',
    }, { timeoutMs: 10_000, ...opts });
    const reply = await ask().catch(async (why) => {
      if (!(why instanceof LlmError) || !why.retryable) throw why;
      await new Promise((go) => setTimeout(go, Math.min(why.retryAfterMs ?? 500, 3000)));
      return ask();
    });
    if (typeof reply?.translated_text !== 'string' || !reply.translated_text.trim()) throw unreadable();
    return reply.translated_text.trim();
  };
}

/** Sarvam 105B, answering in JSON that matches a schema. */
export function createSarvamLlm(opts: Options & { model?: 'sarvam-105b' | 'sarvam-105b-conversations' }): Llm {
  return {
    async completeJson({ name, system, user, schema }) {
      const ask = () => post('/chat/completions', {
        model: opts.model ?? 'sarvam-105b',
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
        temperature: 0.2,
        reasoning_effort: 'low',
        // Our replies are short. This ends the rare one that runs on with blank lines.
        max_tokens: 900,
      }, opts);
      for (let attempt = 1; ; attempt++) {
        const reply = await ask();
        try {
          const choice = reply.choices[0];
          if (choice.finish_reason !== 'stop') throw new Error('incomplete');
          return JSON.parse(choice.message.content);
        } catch {
          if (attempt === 2) throw unreadable();
        }
      }
    },
  };
}

/**
 * Sarvam 105B with tools, one turn at a time. It only says which tool it would
 * like: butler/agent.ts decides what happens.
 */
export function createSarvamThink(opts: Options & { onCall?: () => void; onFail?: (why: unknown) => void }) {
  return async (messages: object[], tools: object[]): Promise<{ text: string; calls: { id: string; name: string; args: string }[] }> => {
    for (let attempt = 1; ; attempt++) {
      try {
        opts.onCall?.();
        const reply = await post('/chat/completions', { model: 'sarvam-105b', messages, tools, tool_choice: 'auto', temperature: 0.2, reasoning_effort: 'low', max_tokens: 2000 }, opts);
        const choice = reply?.choices?.[0];
        const calls = (choice?.message?.tool_calls ?? []).map((c: any) => ({ id: c?.id, name: c?.function?.name, args: c?.function?.arguments }));
        const text = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : '';
        if (!['stop', 'tool_calls'].includes(choice?.finish_reason) || !calls.every((c: any) => [c.id, c.name, c.args].every((v) => typeof v === 'string')) || (!calls.length && !text)) throw unreadable();
        return { text, calls };
      } catch (why) {
        if (attempt === 2 || !(why instanceof LlmError && why.retryable)) {
          opts.onFail?.(why);
          throw why;
        }
      }
    }
  };
}

/** Sarvam Prism: the probability (0 to 1) that the answer to a yes/no question is yes. */
export type YesNo = (state: string, question: { instructions: string; criteria: { true: string; false: string } }) => Promise<number>;
export function createSarvamYesNo(opts: Options): YesNo {
  return async (state, question) => {
    const reply = await post('/systemone', { model: 'sarvam-prism', state, questions: { q: { type: 'noul', ...question } } }, opts);
    const yes = reply?.answers?.q?.noul;
    if (typeof yes !== 'number') throw unreadable();
    return yes;
  };
}

/** Token Factory embeddings: one vector of length 1 for each text, in order. */
export type Embed = (texts: string[]) => Promise<number[][]>;
export function createSarvamEmbed(opts: Options): Embed {
  return async (texts) => {
    const reply = await post('/embeddings', { model: 'embeddinggemma-2', input: texts }, opts);
    const rows = Array.isArray(reply?.data) ? [...reply.data].sort((a, b) => a.index - b.index).map((d) => d.embedding) : [];
    if (rows.length !== texts.length || !rows.every(Array.isArray)) throw unreadable();
    return rows;
  };
}
