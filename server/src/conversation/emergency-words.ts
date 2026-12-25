import { normalise } from './text.ts';

/**
 * A backstop that does not need the LLM. It is deliberately blunt: it can't tell a
 * film from real life, so on its own it mostly leads to a question, not an alarm.
 */
export const DANGERS = [
  'chest_pain', 'breathing', 'unconscious', 'bleeding', 'heart_or_stroke', 'accident', 'fall', 'poison', 'self_harm', 'calls_for_help',
] as const;
export type Danger = (typeof DANGERS)[number];

type Rule = {
  danger: Danger;
  /** A phrase from each group must appear, close together. */
  near: string[][];
  /** The phrase already contains "not" ("saans nahi aa rahi"), so skip the negation check. */
  negative?: true;
};
const RULES: Rule[] = [
  { danger: 'chest_pain', near: [['seene', 'sine', 'chhati', 'chati', 'सीने', 'छाती', 'chest'], ['dard', 'दर्द', 'pain', 'jakdan', 'जकड़न']] },
  { danger: 'breathing', near: [['saans', 'sans', 'साँस', 'सांस'], ['nahi aa', 'nahin aa', 'nahi le', 'nahin le', 'नहीं आ', 'नहीं ले', 'ruk rahi', 'रुक रही', 'phool', 'फूल']], negative: true },
  { danger: 'breathing', near: [['saans', 'sans', 'साँस', 'सांस', 'breathing'], ['dikkat', 'दिक्कत', 'takleef', 'तकलीफ', 'problem', 'trouble', 'difficulty']] },
  { danger: 'breathing', near: [['can t breathe', 'cannot breathe', 'cant breathe', 'unable to breathe', 'not able to breathe', 'can t catch my breath', 'can hardly breathe', 'can barely breathe']], negative: true },
  { danger: 'unconscious', near: [['behosh', 'बेहोश', 'unconscious', 'fainted']] },
  { danger: 'bleeding', near: [['khoon', 'खून', 'ख़ून', 'blood'], ['bah', 'beh', 'बह', 'nikal', 'निकल', 'ruk nahi', 'रुक नहीं']], negative: true },
  { danger: 'heart_or_stroke', near: [['heart attack', 'हार्ट अटैक', 'dil ka daura', 'दिल का दौरा', 'lakwa', 'लकवा', 'stroke', 'स्ट्रोक']] },
  { danger: 'accident', near: [['accident', 'एक्सीडेंट', 'ऐक्सिडेंट', 'दुर्घटना']] },
  { danger: 'fall', near: [['main', 'mai', 'मैं', 'papa', 'पापा', 'mummy', 'मम्मी', 'dadi', 'दादी', 'dada', 'दादा', 'nani', 'नानी', 'nana', 'नाना'], ['gir gaya', 'gir gayi', 'gir gayin', 'gir gaye', 'गिर गया', 'गिर गई', 'गिर गयी', 'गिर गईं', 'गिर गए']] },
  { danger: 'fall', near: [['fell down', 'have fallen', 'has fallen', 'slipped and fell', 'fell off', 'fell in the']] },
  { danger: 'bleeding', near: [['bleeding', 'blood is coming', 'blood coming out', 'blood is oozing', 'losing blood']] },
  { danger: 'self_harm', near: [['kill myself', 'end my life', 'want to die', 'don t want to live']], negative: true },
  { danger: 'calls_for_help', near: [['save me', 'need help immediately']] },
  { danger: 'poison', near: [['zeher', 'zehar', 'ज़हर', 'जहर', 'poison']] },
  { danger: 'self_harm', near: [['khudkushi', 'aatmahatya', 'suicide', 'खुदकुशी', 'ख़ुदकुशी', 'आत्महत्या']] },
  { danger: 'self_harm', near: [['jeena nahi chaht', 'jeene ka mann nahi', 'jeena nahin chaht', 'जीना नहीं चाहत', 'जीने का मन नहीं', 'mar jana chaht', 'mar jaana chaht', 'मर जाना चाहत']], negative: true },
  { danger: 'calls_for_help', near: [['bachao', 'बचाओ', 'ambulance', 'एम्बुलेंस', 'एंबुलेंस', 'turant madad', 'तुरंत मदद', 'emergency', 'इमरजेंसी']] },
];
const NOT = new Set(['nahi', 'nahin', 'nai', 'not', 'no', 'नहीं', 'नही', 'mat'].map(normalise));
/** "Is/are" ends the clause: in "dard ho raha hai saans nahi aa rahi", the "nahi" is not about the pain. */
const CLAUSE_END = new Set(['hai', 'hain', 'tha', 'thi', 'aur', 'है', 'हैं', 'था', 'थी', 'और'].map(normalise));
/** Words from the end of one phrase to the start of the next, or to a "not". */
const REACH = 5;

const compiled = RULES.map((r) => ({ ...r, near: r.near.map((group) => group.map((p) => normalise(p).split(' '))) }));

/** Where a phrase starts and ends. The last word may have an ending: "chaht" matches "chahta". */
function* find(words: string[], phrase: string[]) {
  for (let i = 0; i + phrase.length <= words.length; i++) {
    const matches = phrase.every((p, j) => {
      const word = words[i + j];
      return j === phrase.length - 1 && phrase.length > 1 ? word.startsWith(p) : word === p || (p.length >= 4 && word.startsWith(p));
    });
    if (matches) yield { start: i, end: i + phrase.length - 1 };
  }
}

function isDenied(words: string[], end: number) {
  for (const word of words.slice(end + 1, end + 1 + REACH)) {
    if (NOT.has(word)) return true;
    if (CLAUSE_END.has(word)) return false;
  }
  return false;
}

export function findDangers(transcript: string): Danger[] {
  const found = new Set<Danger>();
  // Per sentence, so a "nahi" in the next one doesn't cancel this one.
  for (const sentence of transcript.split(/[।.!?\n]+/)) {
    const words = normalise(sentence).split(' ');
    for (const rule of compiled) {
      const [first, second] = rule.near.map((group) => group.flatMap((phrase) => [...find(words, phrase)]));
      const hits = second
        ? first.flatMap((a) => second.filter((b) => Math.max(a.start, b.start) - Math.min(a.end, b.end) <= REACH)
          .map((b) => Math.max(a.end, b.end)))
        : first.map((a) => a.end);
      if (hits.some((end) => rule.negative || !isDenied(words, end))) found.add(rule.danger);
    }
  }
  return DANGERS.filter((d) => found.has(d));
}
