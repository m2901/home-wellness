import { words } from './words.ts';

/** Days are "YYYY-MM-DD" strings, so they never shift with the time zone. */
export type Day = string;

const utc = (day: Day) => new Date(`${day}T00:00:00Z`);
export const addDays = (day: Day, n: number): Day => new Date(utc(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: Day, to: Day) => Math.round((utc(to).getTime() - utc(from).getTime()) / 86_400_000);
export const showDay = (day: Day) => utc(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
export const isDay = (s: unknown): s is Day =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(utc(s).getTime()) && utc(s).toISOString().startsWith(s);

export const REPEATS = { once: 'once', daily: 'every day', alternate: 'every 2 days', weekly: 'every week', monthly: 'every month' } as const;
export type Repeat = keyof typeof REPEATS;
export const isRepeat = (s: unknown): s is Repeat => typeof s === 'string' && Object.hasOwn(REPEATS, s);

/** The first date after today for something that repeats, or null if it happens once. */
export function nextRepeat(from: Day, repeat: Repeat, today: Day): Day | null {
  if (repeat === 'once') return null;
  const step = { daily: 1, alternate: 2, weekly: 7 };
  for (let n = 1; ; n++) {
    let day: Day;
    if (repeat === 'monthly') {
      const month = new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1 + n, 1));
      const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
      day = `${month.toISOString().slice(0, 8)}${String(Math.min(Number(from.slice(8)), last)).padStart(2, '0')}`;
    } else day = addDays(from, n * step[repeat]);
    if (day > today) return day;
  }
}

/** The next time a yearly date comes round, today included. 29 February is kept on the 28th in other years. */
export function nextYearly(date: Day, today: Day): Day {
  for (let year = Number(today.slice(0, 4)); ; year++) {
    let day = `${year}-${date.slice(5)}`;
    if (!isDay(day)) day = `${year}-02-28`;
    if (day >= today) return day;
  }
}

const WEEKDAYS = [
  'sunday|ravivar|raviwar|itvar|itwar|रविवार|इतवार', 'monday|somvar|somwar|सोमवार', 'tuesday|mangalvar|mangalwar|मंगलवार',
  'wednesday|budhvar|budhwar|बुधवार', 'thursday|guruvar|guruwar|veervar|गुरुवार|वीरवार', 'friday|shukravar|shukrawar|शुक्रवार',
  'saturday|shanivar|shaniwar|शनिवार',
].map(words);
const MONTHS = [
  'jan\\p{L}*|जनवरी', 'feb\\p{L}*|farvari|फरवरी|फ़रवरी', 'mar|march|मार्च', 'apr\\p{L}*|अप्रैल', 'may|mai|मई', 'june?|जून', 'jul\\p{L}*|जुलाई', 'aug\\p{L}*|agast|अगस्त',
  'sep\\p{L}*|sitambar|सितंबर|सितम्बर', 'oct\\p{L}*|aktubar|अक्टूबर|अक्तूबर', 'nov\\p{L}*|नवंबर|नवम्बर', 'dec\\p{L}*|disambar|दिसंबर|दिसम्बर',
];

const FUTURE = words([
  '\\p{L}*(?:ega|egi|enge|engi|aega|aegi|ayega|ayegi|unga|ungi)', '[\\p{L}\\p{M}]*(?:एगा|एगी|ेगा|ेगी|ेंगे|ूँगा|ूंगा|ूँगी|ूंगी)', 'hoga', 'hogi', 'होगा', 'होगी',
  '(?:jaana|jana|aana|ana|milna|lena|karwana|karana) (?:hai|he)', '(?:जाना|आना|मिलना|लेना|करवाना) है', 'bulaya', 'बुलाया', 'will', 'due',
  'party (?:hai|he|rakhi hai)', 'पार्टी (?:है|रखी है)', 'tomorrow', 'next', 'going to', 'remind',
].join('|'));
// "gaye the" is past, "the party" is English.
export const PAST = words('tha|thi|the(?!\\s+\\p{L})|gaya|gayi|gaye|gya|gyi|kiya|karaya|karwaya|kara|hua|hui|aaya|aayi|mila|mili|khaya|khaayi|था|थी|थे|गया|गई|गयी|गए|किया|कराया|करवाया|हुआ|हुई|आया|आई|मिला|मिली|खाया|went|had|did|was|got|done');
export const isFuture = (text: string) => FUTURE.test(text);

/** The coming day a sentence talks about, or null. "kal" means tomorrow only next to a future verb. */
export function dueDay(text: string, today: Day): Day | null {
  if (words('tomorrow').test(text)) return addDays(today, 1);
  if (!isFuture(text)) return null;
  if (words('kal|कल').test(text)) return addDays(today, 1);
  if (words('parso|parson|परसों|परसो').test(text)) return addDays(today, 2);
  if (words('aaj|aj|today|आज').test(text)) return today;
  const inDays = words('(\\d{1,2}) (?:din|days?|दिन)').exec(text);
  if (inDays) return addDays(today, Number(inDays[1]));
  for (const [i, month] of MONTHS.entries()) {
    const date = words(`(\\d{1,2})(?:st|nd|rd|th)? (?:${month})|(?:${month}) (\\d{1,2})(?:st|nd|rd|th)?`).exec(text);
    const day = date && `2000-${String(i + 1).padStart(2, '0')}-${(date[1] ?? date[2]).padStart(2, '0')}`;
    if (day && isDay(day)) return nextYearly(day, today);
  }
  const weekday = WEEKDAYS.findIndex((w) => w.test(text));
  if (weekday >= 0) return addDays(today, (weekday - utc(today).getUTCDay() + 7) % 7 || 7);
  return null;
}
