import { lookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/** Its message is shown to the person. */
export class CannotRead extends Error {}
export type Page = { title: string; text: string };

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_TEXT = 60_000;
const HOW = 'Send a screenshot of it, or a link to another page.';

// A link must never reach this computer or its home network.
const inside = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) inside.addSubnet(net, bits, 'ipv4');
export const isPublic = (ip: string) => {
  if (isIP(ip) === 4) return !inside.check(ip, 'ipv4');
  // Ordinary public IPv6 addresses start with 2 or 3. 2002: and 64:ff9b: can hide a private IPv4 address.
  return isIP(ip) === 6 && /^[23][0-9a-f]{3}:/i.test(ip) && !/^(?:2002|2001:0{0,4}):/i.test(ip);
};
/** Checked at the moment of connecting, so a name can't be switched to a private address afterwards. */
const publicOnly: LookupFunction = (host, options, done) => lookup(host, { ...options, all: true }, (err, found) => {
  const safe = err ? [] : found.filter((a) => isPublic(a.address));
  if (!safe.length) return done(err ?? new Error('not public'), '', 4);
  if (options.all) done(null, safe);
  else done(null, safe[0].address, safe[0].family);
});

export function checkUrl(link: string): URL {
  let url: URL;
  try { url = new URL(link); } catch { throw new CannotRead('That link doesn’t look right. Check it and try again.'); }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (url.port && !['80', '443'].includes(url.port)) || (isIP(host) && !isPublic(host))) throw new CannotRead('I can only open ordinary public web links.');
  return url;
}

function get(url: URL): Promise<{ status: number; location?: string; type: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).get(url, {
      lookup: publicOnly, signal: AbortSignal.timeout(15_000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FamilyHelper/0.1)', Accept: 'text/html,text/plain', 'Accept-Encoding': 'identity' },
    }, (res) => {
      const parts: Buffer[] = [];
      let size = 0;
      const end = () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, type: res.headers['content-type'] ?? '', body: Buffer.concat(parts) });
      res.on('data', (part: Buffer) => {
        parts.push(part);
        if ((size += part.length) > MAX_BYTES) { end(); req.destroy(); }
      });
      res.on('end', end);
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', middot: '·', bull: '•' };
const decode = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, dec, hex, name) => {
  if (name) return NAMED[name.toLowerCase()] ?? all;
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
});
/** The words on a page, one block to a line. */
export function pageText(html: string): Page {
  const title = decode(/<title[^>]*>([^<]*)/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const text = decode(html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|head|nav|footer|select|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?(?:p|div|li|ul|ol|h[1-6]|tr|td|th|br|section|article|table|dt|dd|header|main|aside|button)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' '))
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
    .filter((l, i, all) => l !== all[i - 1]).join('\n').slice(0, MAX_TEXT);
  return { title, text };
}

/** Reads a public web page. Doesn't log in, run scripts or get round a site that says no. */
export async function readPage(link: string): Promise<Page> {
  let url = checkUrl(link);
  for (let hop = 0; hop < 5; hop++) {
    // A Google Maps list is drawn by scripts, but a link to one place has its name in it.
    if (/(^|\.)google\.[a-z.]+$/.test(url.hostname) && url.pathname.startsWith('/maps')) {
      let place = '';
      try { place = decodeURIComponent(/\/maps\/place\/([^/@]+)/.exec(url.pathname)?.[1] ?? '').replace(/\+/g, ' ').trim(); } catch { /* A broken link. */ }
      if (!place) throw new CannotRead('Google Maps doesn’t let me read its lists. Send a screenshot of the list, or a link to one place.');
      return { title: 'Google Maps', text: place };
    }
    let res;
    try { res = await get(url); } catch { throw new CannotRead(`I couldn’t open that page. ${HOW}`); }
    if (res.status >= 300 && res.status < 400 && res.location) {
      let next: URL;
      try { next = new URL(res.location, url); } catch { throw new CannotRead(`I couldn’t open that page. ${HOW}`); }
      url = checkUrl(next.href);
      continue;
    }
    if (res.status !== 200) throw new CannotRead(`That website doesn’t let me read the page. ${HOW}`);
    if (!/^text\/(?:html|plain)|xhtml/.test(res.type)) throw new CannotRead('That link is a file, not a page. Download it and add it as a file.');
    const page = res.type.startsWith('text/plain') ? { title: '', text: res.body.toString('utf8').slice(0, MAX_TEXT) } : pageText(res.body.toString('utf8'));
    if (page.text.length < 80) throw new CannotRead(`There were no words I could read on that page. ${HOW}`);
    return page;
  }
  throw new CannotRead(`I couldn’t open that page. ${HOW}`);
}
