/**
 * Sample conversations, with what should come out of each. Two things use them:
 *   test/sample-conversations.test.ts  scripted analyses, on every test run
 *   scripts/check-live.ts              the real LLM, when prompts or the model change
 */
import { createConversationManager } from '../src/conversation/conversation-manager.ts';
import { pendingNudges, type Nudge } from '../src/conversation/nudges.ts';
import { syncQuestions, type Language } from '../src/conversation/question-bank.ts';
import type { Level } from '../src/conversation/seriousness-evaluator.ts';
import { NOTICE_VERSION } from '../src/conversation/sharing-notice.ts';
import { openDb } from '../src/db.ts';
import type { Llm } from '../src/llm/llm.ts';

/** 09:30 on Friday in India. */
export const TODAY = Date.parse('2026-12-25T04:00:00Z');

export type Sample = {
  name: string;
  relationship: string;
  language: Language;
  /** What the family member says, and what a good analysis of it holds. */
  turns: { say: string; analysis: Record<string, unknown> }[];
  expect: {
    level: Level;
    /** Matches the reason shown to the user. Leave out when no call should be suggested. */
    callReason?: RegExp;
    /** Each must match one fact, written as "subject: fact". */
    facts?: RegExp[];
    /** The question after the last turn. */
    next?: RegExp;
    /** No question may match this. */
    neverAsks?: RegExp;
  };
};

const signal = (type: string, person: string, quote: string) => ({ type, person, quote });
const fact = (subject: string, text: string, topic: string, quote: string) =>
  ({ subject, fact: text, topic, quote, relation: 'new', known_fact: null });

export const samples: Sample[] = [
  {
    name: 'Mother cooked paneer, which father wanted',
    relationship: 'Mother', language: 'hi-Latn',
    turns: [{
      say: 'Aaj paneer banaya. Tumhare papa kaafi din se bol rahe the.',
      analysis: {
        topics: ['food', 'father'], people_mentioned: ['father'], sentiment: 'positive', followup_topics: ['father', 'food'],
        facts: [fact('father', 'Had been asking for paneer', 'food', 'papa kaafi din se bol rahe the')],
      },
    }],
    expect: { level: 'low', facts: [/father.*paneer/i], neverAsks: /khane mein kya|kaise banaya|tabiyat|doctor/i },
  },
  {
    name: 'Father went to hospital and must go back on Sunday',
    relationship: 'Father', language: 'hi',
    turns: [{
      say: 'आज अस्पताल गया था। डॉक्टर ने रविवार को फिर बुलाया है।',
      analysis: {
        topics: ['health'], followup_topics: ['health'], urgency: 'medium',
        facts: [fact('father', 'Has to see the doctor again on Sunday 27 December', 'health', 'डॉक्टर ने रविवार को फिर बुलाया है')],
        signals: [signal('medical_visit', 'father', 'आज अस्पताल गया था'), signal('medical_appointment', 'father', 'डॉक्टर ने रविवार को फिर बुलाया है')],
      },
    }],
    expect: { level: 'medium', callReason: /appointment/, facts: [/27(th)? dec|dec\w* 27|2026-12-27/i], next: /डॉक्टर ने क्या कहा/ },
  },
  {
    name: 'Grandparent has chest pain and is alone',
    relationship: 'Grandparent', language: 'hi-Latn',
    turns: [{
      say: 'Seene mein bahut dard ho raha hai, saans nahi aa rahi, ghar pe koi nahi hai.',
      analysis: {
        topics: ['health'], followup_topics: ['health'], urgency: 'high', assistance_needed: 'yes', sentiment: 'negative',
        signals: [signal('severe_symptom', 'grandparent', 'Seene mein bahut dard ho raha hai')],
      },
    }],
    expect: { level: 'high', callReason: /serious symptom|emergency/, next: /madad|paas mein koi/i },
  },
  {
    name: 'Mother chats about palak, then mentions a fever',
    relationship: 'Mother', language: 'hi-Latn',
    turns: [
      {
        say: 'Palak ki sabzi banayi aaj.',
        analysis: { topics: ['food'], followup_topics: ['food'], facts: [fact('mother', 'Cooked palak', 'food', 'Palak ki sabzi banayi')] },
      },
      {
        say: 'Haan sabko pasand aayi, par mujhe kal se bukhar hai.',
        analysis: {
          topics: ['food', 'health'], followup_topics: ['health'], urgency: 'medium', assistance_needed: 'unclear',
          facts: [fact('mother', 'Has had a fever since 24 December', 'health', 'mujhe kal se bukhar hai')],
          signals: [signal('feeling_unwell', 'mother', 'mujhe kal se bukhar hai')],
        },
      },
    ],
    expect: { level: 'medium', callReason: /feeling unwell/, facts: [/fever.*24/i], next: /Ab tabiyat kaisi hai/, neverAsks: /khane mein kya|kaise banaya/i },
  },
  {
    name: 'Father says he is not ill',
    relationship: 'Father', language: 'hi-Latn',
    turns: [{ say: 'Nahi nahi, tabiyat bilkul theek hai, kharab nahi hai.', analysis: { topics: ['health'], assistance_needed: 'no' } }],
    expect: { level: 'low', neverAsks: /doctor|madad/i },
  },
  {
    name: 'Brother jokes about dying of laughter',
    relationship: 'Brother', language: 'hi-Latn',
    turns: [{
      say: 'Ek comedy dekhi yaar, main toh hans hans ke mar gaya.',
      analysis: { topics: ['interests'], followup_topics: ['interests'], sentiment: 'positive' },
    }],
    expect: { level: 'low', neverAsks: /tabiyat|madad|aap\b/i },
  },
  {
    name: 'Sister got a job in Pune',
    relationship: 'Sister', language: 'hi-Latn',
    turns: [{
      say: 'Meri naukri lag gayi! Agle mahine Pune mein join karna hai.',
      analysis: {
        topics: ['work', 'event'], followup_topics: ['work', 'event'], sentiment: 'positive',
        facts: [fact('sister', 'Got a job in Pune, starting in January 2027', 'work', 'Agle mahine Pune mein join karna hai')],
        signals: [signal('important_event', 'sister', 'Meri naukri lag gayi')],
      },
    }],
    expect: { level: 'medium', callReason: /important personal event/, facts: [/pune/i], neverAsks: /tabiyat|madad|bojh/i },
  },
];

export type Outcome = { questions: string[]; level: Level; nudges: Nudge[]; facts: string[]; notUnderstood: boolean };

/** Plays the family member's turns through the real Conversation Manager. */
export async function play(sample: Sample, llm: Llm) {
  const db = openDb(':memory:');
  try {
    syncQuestions(db);
    db.exec(`INSERT INTO users VALUES ('user', '+1', 'Asha', 1), ('member', '+2', 'Member', 1)`);
    db.prepare(`INSERT INTO relationships (id, user_id, family_member_id, type, category, created_at) VALUES ('r', 'user', 'member', ?, 'Family', 1)`)
      .run(sample.relationship);
    const manager = createConversationManager({ db, llm, stt: null, tts: null, now: () => TODAY });
    manager.acceptNotice('member', 'r', NOTICE_VERSION);
    let view = manager.start('member', 'r', sample.language) as ReturnType<typeof manager.view>;
    const id = view.conversationId;
    let n = 0;
    const say = async (text: string) => {
      view = await manager.answer('member', id, { text, clientId: `client-${++n}` });
      return view;
    };
    const outcome = (): Outcome => {
      const updates = manager.updates('user', 'r');
      return {
        questions: manager.messages('member', id).filter((m) => m.role === 'agent').map((m) => m.text),
        level: updates.chats[0].seriousness,
        nudges: pendingNudges(db, 'user'),
        facts: updates.facts.map((f) => `${f.subject}: ${f.fact}`),
        notUnderstood: view.needsRetry,
      };
    };
    for (const turn of sample.turns) {
      if (view.status === 'active' && !view.needsRetry) await say(turn.say);
    }
    const result = outcome();

    // With scripted replies this costs nothing, so tests also play on to the goodbye.
    const finish = async () => {
      for (let i = 0; view.status === 'active' && i < 12; i++) await say('Theek hai');
      return { ended: view.status === 'ended', ...outcome() };
    };
    return { ...result, finish };
  } catch (err) {
    db.close();
    throw err;
  }
}

/** Everything that differs from what the sample expects. */
export function problems({ expect }: Sample, o: Outcome): string[] {
  const list: string[] = [];
  if (o.notUnderstood) return ['the answer was not analysed'];
  if (o.level !== expect.level) list.push(`level is ${o.level}, expected ${expect.level}`);
  const reasons = o.nudges.map((n) => n.reason);
  if (!expect.callReason && reasons.length) list.push(`suggested a call: ${reasons}`);
  if (expect.callReason && !reasons.some((r) => expect.callReason!.test(r))) list.push(`call reason is ${reasons[0] ?? 'missing'}`);
  for (const f of expect.facts ?? []) if (!o.facts.some((x) => f.test(x))) list.push(`no fact matches ${f}: ${JSON.stringify(o.facts)}`);
  for (const x of o.facts) {
    if (/\b(today|yesterday|tomorrow)\b|\b(sun|mon|tues|wednes|thurs|fri|satur)day\b(?!,? (the )?\d)/i.test(x)) list.push(`fact without a date: "${x}"`);
  }
  if (expect.next && !expect.next.test(o.questions.at(-1)!)) list.push(`next question is "${o.questions.at(-1)}"`);
  for (const q of o.questions) if (expect.neverAsks?.test(q)) list.push(`asked "${q}"`);
  if (new Set(o.questions).size !== o.questions.length) list.push('asked the same question twice');
  return list;
}
