import { dueDay, type Day, type Repeat } from './dates.ts';
import { words } from './words.ts';

export type Draft = { name: string; date: Day; repeat: Repeat };

const WEEKDAY = 'sunday|monday|tuesday|wednesday|thursday|friday|saturday|ravivar|itvar|somvar|mangalvar|budhvar|guruvar|veervar|shukravar|shanivar|रविवार|इतवार|सोमवार|मंगलवार|बुधवार|गुरुवार|वीरवार|शुक्रवार|शनिवार';
const EVERY = 'every|har|हर';
const REPEAT: [Repeat, string][] = [
  ['alternate', `(?:every|har|हर) (?:2|two|do|दो) (?:days?|din|दिन)(?: (?:mein|में))?|every other day|ek din chhod ?kar|एक दिन छोड़ ?कर`],
  ['daily', `(?:${EVERY}) (?:day|din|roz|दिन|रोज़|रोज)|everyday|daily|roz|rozana|रोज़ाना|रोजाना|रोज़|रोज`],
  ['weekly', `(?:${EVERY}) (?:week|hafte|हफ्ते|हफ़्ते)|weekly|(?:${EVERY})(?= (?:${WEEKDAY}))`],
  ['monthly', `(?:${EVERY}) (?:month|mahine|mahina|महीने)|monthly`],
];
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\\p{L}*|farvari|mai|agast|sitambar|aktubar|disambar|जनवरी|फरवरी|फ़रवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|सितम्बर|अक्टूबर|अक्तूबर|नवंबर|नवम्बर|दिसंबर|दिसम्बर';
/** Everything that says when, or gives the order, and so isn't part of what to remember. */
const NOISE = [
  `(?:on )?(?:the )?\\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:${MONTH})(?: (?:ko|को))?`, `(?:on )?(?:${MONTH}) \\d{1,2}(?:st|nd|rd|th)?`,
  '(?:in )?\\d{1,2} (?:days?|din|दिन)(?: (?:baad|mein|बाद|में))?', `(?:on )?(?:${WEEKDAY})(?: (?:ko|को))?`,
  'tomorrow|today|kal|parso|parson|aaj|कल|परसों|आज', 'please|zara|ज़रा|mujhe|मुझे',
  'remind me|remind|set a reminder|reminder|yaad (?:dila|kara)\\p{L}*(?: dena)?|याद (?:दिला|करा)[\\p{L}\\p{M}]*(?: देना)?',
  'ke (?:baare|bare) (?:mein|me)|के बारे में', '(?:pooch|puch)\\p{L}*|पूछ[\\p{L}\\p{M}]*', 'ask',
].map(words);

/** Reads "Papa se roz construction ke baare mein poochna" into something to check and save. */
export function draftTrack(text: string, today: Day, person: RegExp | null): Draft {
  const repeat = REPEAT.find(([, pattern]) => words(pattern).test(text))?.[0] ?? 'once';
  let name = text.normalize('NFC').replace(/[.,।!?]+/g, ' ');
  const cut = (re: RegExp) => { for (let i = 0; i < 5 && re.test(name); i++) name = name.replace(re, ' ').replace(/\s+/g, ' ').trim(); };
  // "remind" makes dueDay read "kal" as tomorrow: a reminder is never about the past.
  const date = dueDay(`${text.replace(words(REPEAT[0][1]), ' ')} remind`, today) ?? today;
  for (const [, pattern] of REPEAT) cut(words(pattern));
  if (person) cut(words(`(?:${person.source}) (?:se|ko|से|को)|my (?:${person.source})|(?:ask|to) (?:${person.source})`));
  NOISE.forEach(cut);
  name = name.replace(/^(?:(?:to|about|that|on|and|ki|ke|ka|ko|की|के|का|को|कि) )+/i, '').replace(/(?: (?:to|about|on|hai|है|ko|को))+$/i, '').trim();
  return { name: name.slice(0, 80), date, repeat };
}
