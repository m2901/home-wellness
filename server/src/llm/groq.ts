import { LlmError, type Llm } from './llm.ts';

const URL = 'https://api.groq.com/openai/v1/chat/completions';

// Must support strict structured outputs and reasoning_effort:
// https://console.groq.com/docs/structured-outputs
const DEFAULT_MODEL = 'openai/gpt-oss-120b';

export function createGroq(opts: { apiKey: string; model?: string; timeoutMs?: number; fetch?: typeof fetch }): Llm {
  const send = opts.fetch ?? fetch;
  return {
    async completeJson({ name, system, user, schema }) {
      let res: Response;
      let text: string;
      try {
        res = await send(URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opts.apiKey}` },
          body: JSON.stringify({
            model: opts.model || DEFAULT_MODEL,
            messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
            response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } },
            temperature: 0,
            reasoning_effort: 'medium',
            include_reasoning: false,
            max_completion_tokens: 4000,
          }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
        });
        text = await res.text();
      } catch (err) {
        const reason = err instanceof Error && err.name === 'TimeoutError' ? 'timed out' : 'could not be reached';
        throw new LlmError(`Groq ${reason}`, { retryable: true });
      }

      if (!res.ok) {
        const seconds = Number(res.headers.get('retry-after') || NaN);
        throw new LlmError(`Groq returned ${res.status}`, {
          retryable: res.status === 429 || res.status === 422 || res.status >= 498,
          retryAfterMs: Number.isFinite(seconds) ? seconds * 1000 : undefined,
        });
      }
      try {
        const choice = JSON.parse(text).choices[0];
        if (choice.finish_reason !== 'stop') throw new Error('incomplete');
        return JSON.parse(choice.message.content);
      } catch {
        throw new LlmError('Groq returned an incomplete or unreadable reply', { retryable: true });
      }
    },
  };
}
