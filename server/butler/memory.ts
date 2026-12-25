import type { Day } from './dates.ts';

export type Memory = {
  id: string;
  /** Whose butler remembers this. Never shown to, or searched for, anyone else. */
  owner: string;
  about: string;
  topic: string;
  en: string;
  hi: string;
  /** The words it came from, so an answer can show where it got something. */
  source: string;
  day: Day;
  due: { day: Day; what: string; question?: { id: string; text: string; speech?: string } } | null;
  reminded: boolean;
  /** Something that still has to be done, and the day to bring it up next. Null for plain facts. */
  todo: { done: boolean; next: Day } | null;
};
export type Doc = {
  /** Who "about" is to the owner, such as "Suresh, their father", so a question about "Papa" makes sense. */
  who?: string;
  id: string; owner: string; about: string; text: string; source: string; day: Day | null };
export type Hit = Doc & { score: number };

/** One idea, many spellings. This is what lets "dawai" find "medicine" and "दवा". */
const CONCEPTS: [string, string][] = [
  ['c:doctor', 'doctor doc dr hospital clinic checkup appointment डॉक्टर अस्पताल'],
  ['c:test', 'test report result jaanch blood xray scan टेस्ट रिपोर्ट जांच जाँच'],
  ['c:medicine', 'medicine medicines tablet tablets dawai dawa दवाई दवा'],
  ['c:ill', 'fever bukhar pain dard kamzori weak weakness unwell sick ill bimar बुखार दर्द कमज़ोरी बीमार'],
  ['c:health', 'health tabiyat tabiyet तबीयत तबियत'],
  ['c:food', 'food eat ate khana khaya lunch dinner breakfast nashta खाना खाया नाश्ता'],
  ['c:sleep', 'sleep slept neend soya नींद'],
  ['c:build', 'construction house home building makaan makan ghar cement plaster chhat mistri roof work मकान घर छत सीमेंट'],
  ['c:social', 'friend friends dost party met social दोस्त'],
  ['c:birthday', 'birthday bday janamdin janmadin born जन्मदिन'],
  ['c:anniversary', 'anniversary salgirah shaadi wedding सालगिरह शादी'],
];
const CONCEPT = new Map(CONCEPTS.flatMap(([id, list]) => list.split(' ').map((w) => [w.normalize('NFC'), id] as const)));
/** An illness, a test and a doctor all answer a question about health. */
const HEALTH = ['c:doctor', 'c:test', 'c:medicine', 'c:ill'];
const IGNORE = new Set(('a an the is are was were be to of on in at for and or my your his her their i me you it do did does has have had what when who how why which about any tell know '
  + 'hai hain tha thi the ka ki ke ko ne se mein me par aur kya kab kaun kaise kyun kahan aaj kal hua hui '
  + 'है हैं था थी थे का की के को ने से में पर और क्या कब कौन कैसे क्यों आज कल').split(' ').map((w) => w.normalize('NFC')));

function terms(text: string): string[] {
  const found = text.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return found.filter((w) => !IGNORE.has(w)).flatMap((w) => {
    const concept = CONCEPT.get(w);
    return concept ? [w, concept, ...(HEALTH.includes(concept) ? ['c:health'] : [])] : [w];
  });
}

/**
 * The "retrieval" half of RAG: finds the notes that fit a question, using BM25
 * over words and concepts. It is free, runs locally and explains itself.
 * To use embeddings later, replace this function and keep the owner check.
 */
export function retrieve(docs: Doc[], q: { owner: string; text: string; about?: string | null; limit?: number }): Hit[] {
  const mine = docs.filter((d) => d.owner === q.owner && (!q.about || d.about === q.about));
  const indexed = mine.map((d) => terms(`${d.text} ${d.source}`));
  const average = indexed.reduce((n, t) => n + t.length, 0) / (mine.length || 1) || 1;
  const wanted = [...new Set(terms(q.text))];
  return mine.map((doc, i) => {
    let score = 0;
    for (const term of wanted) {
      const count = indexed[i].filter((t) => t === term).length;
      if (!count) continue;
      const containing = indexed.filter((t) => t.includes(term)).length;
      const idf = Math.log(1 + (mine.length - containing + 0.5) / (containing + 0.5));
      score += idf * ((count * 2.2) / (count + 1.2 * (0.25 + (0.75 * indexed[i].length) / average)));
    }
    return { ...doc, score };
  }).filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || (b.day ?? '').localeCompare(a.day ?? ''))
    .slice(0, q.limit ?? 4);
}
