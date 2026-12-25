import type { Item } from './world.ts';

/**
 * Regional languages. Aarohi thinks in English and Hinglish. For these people her words
 * are translated on the way out, and theirs on the way in. Their own words are always kept.
 */
type Regional = {
  /** In its own script, for the picker. */
  name: string; code: string;
  /** A female Bulbul v4 voice. */
  voice: string;
  /** Danger, in case the translation fails or softens it. Only the plainest ways to say it. */
  danger: RegExp;
};
export const REGIONAL = {
  ta: { name: 'தமிழ்', code: 'ta-IN', voice: 'nila_ta_customer',
    danger: /(?:நெஞ்சு|மார்பு|நெஞ்சில்|மார்பில்)\s*வலி|மூச்சு\s*(?:விட\s*முடிய|திணற|வரல|வரவில்லை)|மயங்கி|மயக்கம்|மாரடைப்பு|பக்கவாதம்|கீழே\s*விழுந்|ரத்தம்\s*(?:வருது|கொட்ட|நிக்கல)|தற்கொலை|காப்பாத்து|காப்பாற்று|ஆம்புலன்ஸ்/u },
  bn: { name: 'বাংলা', code: 'bn-IN', voice: 'roopa_bn_conversational',
    danger: /বুকে\s*(?:খুব\s*)?(?:ব্যথা|ব্যাথা|যন্ত্রণা)|শ্বাস\s*(?:কষ্ট|নিতে\s*(?:পারছি|পারছে|কষ্ট))|শ্বাসকষ্ট|অজ্ঞান|হার্ট\s*অ্যাটাক|স্ট্রোক|পড়ে\s*(?:গেছি|গেছে|গিয়েছি|গিয়েছে|গেলাম)|রক্ত\s*(?:পড়ছে|বের\s*হচ্ছে|বন্ধ\s*হচ্ছে\s*না)|আত্মহত্যা|বাঁচাও|অ্যাম্বুলেন্স/u },
  mr: { name: 'मराठी', code: 'mr-IN', voice: 'ishita_mr_conversational',
    danger: /छातीत\s*(?:खूप\s*)?(?:दुख|कळ)|श्वास\s*(?:घेता\s*येत\s*नाही|घ्यायला\s*त्रास|लागतोय)|बेशुद्ध|हृदयविकार|हार्ट\s*अ[ॅटै]|अर्धांगवायू|(?:मी|आई|बाबा)\s*(?:खाली\s*)?पडल[ोेीा]|रक्त\s*(?:वाहत|थांबत\s*नाही)|आत्महत्या|वाचवा|रुग्णवाहिका/u },
  te: { name: 'తెలుగు', code: 'te-IN', voice: 'sravani_te_companion',
    danger: /(?:ఛాతీ|ఛాతి|ఛాతీలో|ఛాతిలో|గుండె|గుండెల్లో|గుండెలో)\s*నొప్పి|ఊపిరి\s*(?:ఆడ|అంద|తీసుకోలే)|స్పృహ|గుండెపోటు|పక్షవాతం|కింద\s*పడ|రక్తం\s*(?:కారు|వస్తో|ఆగడం)|ఆత్మహత్య|కాపాడ|అంబులెన్స్/u },
} satisfies Record<string, Regional>;
export type RegionalLang = keyof typeof REGIONAL;
export type Lang = 'en' | 'hi' | RegionalLang;
export const isRegional = (lang: unknown): lang is RegionalLang => typeof lang === 'string' && Object.hasOwn(REGIONAL, lang);
// Some Bengali letters can be typed in two ways. Both sides are put in the same form.
const DANGER = Object.values(REGIONAL).map((l) => new RegExp(l.danger.source.normalize('NFC'), 'u'));
export const saysDanger = (text: string) => DANGER.some((re) => re.test(text.normalize('NFC')));

/** Throws if it can't. */
export type Translate = (text: string, from: string, to: string) => Promise<string>;

/** Labels people know in English, whatever they speak. */
const SAME = new Set(['Voice note', 'Message', 'Vault', '']);
const AT_ONCE = 5;

/** Translates what Aarohi says, once per sentence and language. */
export function createWording(opts: { /** Null when switched off. */ translate: () => Translate | null; /** A sentence is ready. */ ready: () => void }) {
  /** Null: it couldn't be translated, so the original is shown. */
  const known = new Map<string, string | null>();
  const pending = new Map<string, Promise<string | null>>();
  let active = 0;
  const queue: (() => void)[] = [];
  const turn = () => new Promise<void>((go) => { if (active < AT_ONCE) { active++; go(); } else queue.push(go); });
  const leave = () => { const next = queue.shift(); if (next) next(); else active--; };

  function get(text: string, lang: RegionalLang, from = 'en-IN'): Promise<string | null> {
    const key = `${lang}|${text}`;
    if (SAME.has(text)) return Promise.resolve(text);
    if (known.has(key)) return Promise.resolve(known.get(key)!);
    const translate = opts.translate();
    if (!translate) return Promise.resolve(null);
    if (!pending.has(key)) {
      pending.set(key, (async () => {
        await turn();
        let done: string | null = null;
        try { done = (await translate(text, from, REGIONAL[lang].code)).trim() || null; } catch { /* The original is shown. */ }
        leave();
        known.set(key, done);
        pending.delete(key);
        opts.ready();
        return done;
      })());
    }
    return pending.get(key)!;
  }
  /** What to show now. Undefined while it is on its way. */
  function now(text: string, lang: RegionalLang, start: boolean, from?: string): string | undefined {
    const key = `${lang}|${text}`;
    if (SAME.has(text)) return text;
    if (known.has(key)) return known.get(key) ?? text;
    if (start && opts.translate()) { void get(text, lang, from); return undefined; }
    return text;
  }
  return {
    get, now,
    /** Lets sentences that failed be tried again. */
    retry() { for (const [key, value] of known) if (value === null) known.delete(key); },
  };
}
export type Wording = ReturnType<typeof createWording>;

const sourceOf = (item: { from: string; hinglish?: true }) => (item.from === 'butler' && item.hinglish ? 'hi-IN' : 'en-IN');

type FeedItem = Omit<Item, 'ref' | 'task'> & { task?: { steps: { label: string }[] }; kindOfCard?: string };
type View = { me: { lang: Lang }; thinking: boolean; feed: FeedItem[]; memories: { text: string }[]; upcoming: { text: string }[] };

/** One phone in its owner's language. Names to choose from and exact details stay as they were written. */
export function inTheirLanguage<V extends View>(view: V, wording: Wording) {
  const lang = view.me.lang;
  if (!isRegional(lang)) return view;
  let waiting = false;
  const feed = view.feed.flatMap((item, i): FeedItem[] => {
    const open = !!item.choices && !item.picked;
    // Old messages are translated only if that was already paid for.
    const start = open || i >= view.feed.length - 5;
    let missing = false;
    const from = sourceOf(item);
    const say = (text: string) => {
      const said = wording.now(text, lang, start, from);
      if (said === undefined) missing = true;
      return said ?? text;
    };
    let shown: FeedItem;
    if (item.from === 'me' || item.said === lang) shown = item;
    else if (item.from !== 'butler') {
      const text = say(item.text);
      shown = { ...item, text, original: text === item.text ? item.original : item.original ?? item.text };
    } else {
      const text = say(item.text);
      shown = {
        ...item, text, speech: text === item.text ? item.speech : undefined, locale: text === item.text ? undefined : REGIONAL[lang].code,
        lines: item.exact ? item.lines : item.lines?.map(say),
        choices: item.choices?.map((c) => (c.id.startsWith('pick:') ? c : { ...c, label: say(c.label) })),
        sample: open && item.sample ? say(item.sample) : item.sample,
        // The message itself goes out as it was written, so that is shown too.
        original: item.draft,
        ...(item.link && item.kindOfCard === 'todo' ? { link: { ...item.link, label: say(item.link.label) } } : {}),
        ...(item.task ? { task: { ...item.task, steps: item.task.steps.map((s) => ({ ...s, label: say(s.label) })) } } : {}),
      };
    }
    if (!missing) return [shown];
    waiting = true;
    // An emergency is shown at once, in whatever words there are.
    return item.urgent ? [shown] : [];
  });
  const note = <T extends { text: string }>(n: T) => ({ ...n, text: wording.now(n.text, lang, true) ?? n.text });
  const ui = (text: string) => wording.now(text, lang, true) ?? text;
  return {
    ...view, feed, thinking: view.thinking || waiting, memories: view.memories.map(note), upcoming: view.upcoming.map(note),
    locale: REGIONAL[lang].code, ui: { next: ui('What’s next?'), ask: ui('Ask Aarohi') },
  };
}

/** What the voice reads for a card, and in which language. Null: use the usual Hindi or English wording. */
export async function spokenIn(item: Item, lang: Lang, wording: Wording): Promise<{ text: string; code: string; voice: string } | null> {
  if (!isRegional(lang)) return null;
  const text = await wording.get(item.text, lang, sourceOf(item));
  if (!text) return null;
  return { text: [text, ...(item.options ?? []).map((o, i, all) => (all.length > 1 ? `${i + 1}: ${o.name}.` : `${o.name}.`))].join(' '), code: REGIONAL[lang].code, voice: REGIONAL[lang].voice };
}
