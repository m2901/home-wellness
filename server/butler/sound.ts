/** Sends a voice note, or the part of it that was asked for. iPhones ask for the first two bytes, and don't play the sound if they get all of it. */
export function sound(range: string | undefined, { data, mimeType }: { data: Uint8Array; mimeType: string }): Response {
  const size = data.length;
  const headers = { 'Content-Type': mimeType, 'Accept-Ranges': 'bytes' };
  const asked = /^bytes=(\d*)-(\d*)$/.exec(range?.trim() ?? '');
  if (!asked || (!asked[1] && !asked[2])) return new Response(new Uint8Array(data), { headers: { ...headers, 'Content-Length': String(size) } });
  // "-500" means the last 500 bytes.
  const from = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2]));
  const to = asked[1] && asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1;
  if (from > to) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
  return new Response(new Uint8Array(data.subarray(from, to + 1)), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${from}-${to}/${size}`, 'Content-Length': String(to - from + 1) } });
}
