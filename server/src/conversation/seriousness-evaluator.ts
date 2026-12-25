import type { Analysis, Signal } from './answer-analyser.ts';
import { findDangers, type Danger } from './emergency-words.ts';
import { normalise } from './text.ts';

export const LEVELS = ['low', 'medium', 'high'] as const;
export type Level = (typeof LEVELS)[number];
export const higher = (a: Level, b: Level) => (LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b);

export type Reason =
  | { kind: 'signal'; type: Signal['type']; person: string }
  | { kind: 'words'; danger: Danger }
  | { kind: 'help_unclear' };

export type Evaluation = {
  level: Level;
  /** Low: carry on. Medium: suggest a call. High: strongly recommend one. Nothing here ever places a call. */
  action: 'continue' | 'suggest_call' | 'strongly_recommend_call';
  reasons: Reason[];
  /** Question intents to ask next because something is uncertain, most important first. */
  clarify: string[];
};

const ACTIONS = { low: 'continue', medium: 'suggest_call', high: 'strongly_recommend_call' } as const;

const YES = new Set([
  'haan', 'han', 'ha', 'haa', 'haan ji', 'ji', 'ji haan', 'haan haan', 'yes', 'hmm', 'hm', 'हाँ', 'हां', 'हा', 'जी', 'हाँ जी', 'हां जी',
  'जी हाँ', 'जी हां', 'हाँ हाँ', 'हां हां', 'हम्म',
].map(normalise));
/** Someone else's illness is news, not a reason to call this family member. */
const OUTSIDER = /neighbou?r|colleague|friend|acquaintance|doctor|boss|teacher|celebrity|actor|stranger|unknown/i;

/**
 * Decides how serious one answer is. Plain rules, no LLM: the same signs always
 * give the same level. The analyser's own "urgency" and "sentiment" don't set it.
 */
export function evaluateSeriousness(input: {
  /** Null if the answer could not be analysed. Emergency words still count. */
  analysis: Analysis | null;
  transcript: string;
  /** Intent of the question being answered, if it came from the bank. */
  questionIntent: string | null;
}): Evaluation {
  const { analysis: a } = input;
  const dangers = findDangers(input.transcript);
  const reasons: Reason[] = [];
  const clarify: string[] = [];
  let level = 'low' as Level;
  const raise = (to: Level, ...why: Reason[]) => {
    level = higher(level, to);
    reasons.push(...why);
  };
  const result = (): Evaluation => ({ level, action: ACTIONS[level], reasons, clarify: [...new Set(clarify)] });

  // A lone "haan" to "do you need help?" may be a real yes, or noise that
  // speech-to-text turned into one. Tell the user, but ask before calling it serious.
  if (input.questionIntent === 'clarify_assistance' && YES.has(normalise(input.transcript))) {
    raise('medium', { kind: 'help_unclear' });
    clarify.push('clarify_help_kind');
    return result();
  }

  if (!a) {
    if (dangers.length) {
      const sure = dangers.length >= 2 || dangers.includes('self_harm') || dangers.includes('calls_for_help');
      raise(sure ? 'high' : 'medium', ...dangers.map((danger): Reason => ({ kind: 'words', danger })));
      clarify.push('clarify_assistance', 'clarify_support');
    }
    return result();
  }

  const signals = a.signals.filter((s) => s.verified);
  const close = signals.filter((s) => !OUTSIDER.test(s.person));
  const of = (...types: Signal['type'][]) => close.filter((s) => types.includes(s.type));
  const why = (list: Signal[]) => list.map((s): Reason => ({ kind: 'signal', type: s.type, person: s.person }));

  // High: danger, serious symptoms, or help needed because something is wrong.
  const emergency = of('emergency');
  const severe = of('severe_symptom');
  const wantsHelp = of('needs_help_now');
  const somethingWrong = a.concerns.length > 0 || a.health.length > 0 || of('feeling_unwell', 'emotional_distress').length > 0;
  if (emergency.length) raise('high', ...why(emergency));
  if (severe.length) raise(a.assistance_needed === 'no' ? 'medium' : 'high', ...why(severe));
  if (wantsHelp.length) {
    raise(somethingWrong || dangers.length ? 'high' : 'medium', ...why(wantsHelp));
    if (level !== 'high') clarify.push('clarify_help_kind');
  }
  if (dangers.includes('self_harm')) {
    raise(of('emotional_distress').length ? 'high' : 'medium', { kind: 'words', danger: 'self_harm' });
    clarify.push('clarify_support');
  }

  // Medium: deserves personal attention. A finished hospital visit alone does not.
  const personal = of('feeling_unwell', 'medical_appointment', 'emotional_distress', 'important_event');
  if (personal.length) raise('medium', ...why(personal));

  // Uncertain: ask, don't escalate.
  if (LEVELS.indexOf(level) < 2) {
    const grave = (s: Signal) => ['emergency', 'needs_help_now', 'severe_symptom'].includes(s.type);
    const doubtful = a.signals.some((s) => grave(s) && (!s.verified || OUTSIDER.test(s.person)));
    if (doubtful || (dangers.length && a.assistance_needed !== 'no')) clarify.push('clarify_assistance');
  }
  return result();
}
