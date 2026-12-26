import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { REPEATS } from '../butler/dates.ts';
import { REGIONAL } from '../butler/languages.ts';
import { GROUPS, LABELS } from '../butler/vault.ts';
import { RELATIONS } from '../butler/world.ts';

const read = (file: string) => readFileSync(new URL(`../butler/web/${file}`, import.meta.url), 'utf8');
const WORDS: Record<string, Record<string, string>> = JSON.parse(read('words.json'));
const LANGS = ['hi', ...Object.keys(REGIONAL)];
const slots = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join();

/** Every text the page passes to w(...), except ones that are only compared with. */
function used(src: string) {
  const keys = new Set<string>();
  for (const m of src.matchAll(/(?<![\w.])w\(/g)) {
    let depth = 1;
    let quoted = false;
    let text = '';
    for (let i = m.index + 2; i < src.length; i++) {
      const c = src[i];
      if (c === "'") quoted = !quoted;
      else if (!quoted && '([{'.includes(c)) depth++;
      else if (!quoted && ')]}'.includes(c) && !--depth) break;
      else if (!quoted && c === ',' && depth === 1) break; // The names that go in come after this.
      text += c;
    }
    for (const t of text.matchAll(/(===\s*)?'([^']*)'/g)) if (!t[1] && t[2]) keys.add(t[2]);
  }
  return [...keys];
}

/** Longer help text may still be in English. Buttons, tabs and headings may not. */
const SHORT = 36;

test('every button and heading on the phones has wording in every language', () => {
  const page = used(read('app.js'));
  assert.ok(page.length > 150, `only ${page.length} found`);
  const fromServer = [...Object.values(REPEATS), ...Object.values(GROUPS), ...Object.values(LABELS), ...Object.keys(RELATIONS), ...Object.values(RELATIONS).map((r) => r.category)];
  const missing = [...page.filter((k) => k.length <= SHORT), ...fromServer, 'Family', 'Notes', 'Tracks', 'Vault', 'Call', 'Next', 'Skip', 'Every day'].flatMap((k) => LANGS.filter((l) => !WORDS[k]?.[l]?.trim()).map((l) => `${l}: ${k}`));
  assert.deepEqual(missing, []);
});

test('wording keeps its blanks, and is in the right script', () => {
  const script: Record<string, RegExp> = { ta: /\p{Script=Tamil}/u, bn: /\p{Script=Bengali}/u, mr: /\p{Script=Devanagari}/u, te: /\p{Script=Telugu}/u, gu: /\p{Script=Gujarati}/u, kn: /\p{Script=Kannada}/u, ml: /\p{Script=Malayalam}/u, pa: /\p{Script=Gurmukhi}/u, od: /\p{Script=Oriya}/u };
  const wrong: string[] = [];
  for (const [key, said] of Object.entries(WORDS)) for (const lang of LANGS) {
    const text = said[lang] ?? '';
    const loan = new Set(Object.values(said)).size <= 2; // Words such as “Notes”, the same in every language.
    const foreign = Object.entries(script).some(([l, re]) => l !== lang && re.test(text));
    if (slots(text) !== slots(key) || foreign || (lang !== 'hi' && !script[lang].test(text) && !loan)) wrong.push(`${lang}: ${key} -> ${text}`);
  }
  assert.deepEqual(wrong, []);
});
