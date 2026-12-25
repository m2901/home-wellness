import { LlmError } from './llm.ts';

const API = 'https://api.sarvam.ai/doc-ai/v1/job';
/** What Document AI reads, by file ending. */
export const DOC_TYPES: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
export type ReadDocument = (file: { data: Uint8Array; name: string; mimeType: string }) => Promise<string>;

/** Sarvam Vision (Document AI, "Parse"): a photo, PDF or Word file becomes text. Up to 20 pages. */
export function createSarvamDocs(opts: { apiKey: string; timeoutMs?: number; pollMs?: number; fetch?: typeof fetch }): ReadDocument {
  async function call(path: string, body?: FormData): Promise<any> {
    let res: Response;
    try {
      res = await (opts.fetch ?? fetch)(API + path, {
        method: body ? 'POST' : 'GET', headers: { 'api-subscription-key': opts.apiKey }, body, signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) return await res.json();
    } catch {
      throw new LlmError('Sarvam documents could not be reached', { retryable: true });
    }
    throw new LlmError(`Sarvam documents returned ${res.status}`, { retryable: res.status === 429 || res.status >= 500 });
  }
  return async ({ data, name, mimeType }) => {
    const form = new FormData();
    // The real file name may hold a person's name, and isn't needed.
    form.set('file', new Blob([new Uint8Array(data)], { type: mimeType }), `document.${name.split('.').pop()!.toLowerCase()}`);
    form.set('output_format', 'md');
    const { job_id } = await call('/parse', form);
    if (typeof job_id !== 'string') throw new LlmError('Sarvam documents sent an unreadable reply', { retryable: true });
    const id = encodeURIComponent(job_id);
    const until = Date.now() + (opts.timeoutMs ?? 60_000);
    for (;;) {
      const { status } = await call(`/${id}/status`);
      if (status === 'completed' || status === 'partially_completed') break;
      if (status === 'failed' || status === 'rejected') throw new LlmError(`Sarvam documents: the job ${status}`, { retryable: false });
      if (Date.now() > until) throw new LlmError('Sarvam documents took too long', { retryable: true });
      await new Promise((r) => setTimeout(r, opts.pollMs ?? 1500));
    }
    const result = await call(`/${id}/results`);
    const blocks = (result.documents ?? []).flatMap((d: any) => (d.pages ?? []).flatMap((p: any) => p.blocks ?? []));
    return blocks.map((b: any) => b.text).filter((t: unknown) => typeof t === 'string').join('\n').trim();
  };
}
