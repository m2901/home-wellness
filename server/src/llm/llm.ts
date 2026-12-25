export type LlmRequest = {
  /** Short identifier for the schema, e.g. "answer_analysis". */
  name: string;
  system: string;
  user: string;
  /** JSON Schema the reply should match. Callers still validate the reply. */
  schema: Record<string, unknown>;
};

/** A provider. Implement this one method to replace Groq. */
export interface Llm {
  /** Resolves to parsed JSON, or rejects with LlmError. */
  completeJson(request: LlmRequest): Promise<unknown>;
}

/** Messages must never contain prompts, replies or keys: they end up in logs. */
export class LlmError extends Error {
  retryable: boolean;
  retryAfterMs: number | undefined;
  constructor(message: string, opts: { retryable: boolean; retryAfterMs?: number }) {
    super(message);
    this.name = 'LlmError';
    this.retryable = opts.retryable;
    this.retryAfterMs = opts.retryAfterMs;
  }
}
