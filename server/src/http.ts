import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';

export type Status = 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 502 | 503;

export const fail = (status: Status, message: string): never => {
  throw new HTTPException(status, { message });
};

export async function body<S extends z.ZodType>(c: { req: { json(): Promise<unknown> } }, schema: S): Promise<z.infer<S>> {
  const result = schema.safeParse(await c.req.json().catch(() => null));
  if (!result.success) return fail(400, result.error.issues[0]?.message ?? 'Invalid request.');
  return result.data;
}
