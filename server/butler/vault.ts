import { randomUUID } from 'node:crypto';
import type { Day } from './dates.ts';
import { words } from './words.ts';

/** Message is shown to the person. world.ts turns it into its own Problem. */
export class VaultProblem extends Error {}

export const GROUPS = {
  bank: 'Bank accounts', insurance: 'Insurance', investment: 'Investments', property: 'Property', legal: 'Wills and legal papers', other: 'Other',
} as const;
export type Group = keyof typeof GROUPS;
export const isGroup = (g: unknown): g is Group => typeof g === 'string' && Object.hasOwn(GROUPS, g);

const GROUP_WORDS: [Group, RegExp][] = [
  ['legal', words('will|last will|testament|wasiyat|power of attorney|legal|vakil|lawyer|advocate|वसीयत|वकील')],
  ['insurance', words('insurance|policy|policies|lic|insurer|sum assured|premium|mediclaim|bima|बीमा|पॉलिसी')],
  ['investment', words('mutual funds?|shares?|stocks?|demat|sip|ppf|epf|nps|bonds?|investments?|fixed deposit|fd|folio|nivesh|निवेश|शेयर')],
  ['property', words('property|properties|house|flat|plot|land|sale deed|registry|makaan|makan|zameen|मकान|ज़मीन|जमीन|रजिस्ट्री')],
  ['bank', words('bank|savings|current account|account|khata|locker|passbook|बैंक|खाता|लॉकर')],
];
export const groupOf = (text: string): Group => GROUP_WORDS.find(([, re]) => re.test(text))?.[0] ?? 'other';

/** What a record says. All free text, all optional except the name. */
export const FIELDS = ['name', 'institution', 'reference', 'nominee', 'where', 'contact', 'note'] as const;
export type Field = (typeof FIELDS)[number];
export type Draft = Record<Field, string> & { group: Group };
export type Entry = Draft & { id: string; owner: string; kind: 'record' | 'instruction'; file: { id: string; name: string } | null; day: Day };
/** One person's permission. Checked every time something is shown, so taking it back works at once. */
type Grant = { owner: string; to: string; groups: Group[]; files: boolean; since: Day };
type Event = { owner: string; day: Day; time: string; text: string };

/** What a family member would need to act on each kind of record. */
const NEEDED: Record<Group, Field[]> = {
  bank: ['institution', 'reference', 'nominee', 'where'], insurance: ['institution', 'reference', 'nominee', 'where', 'contact'], investment: ['institution', 'reference', 'nominee', 'where'],
  property: ['where', 'contact'], legal: ['where', 'contact'], other: ['where'],
};
export const LABELS: Record<Field, string> = { name: 'What is it?', institution: 'Bank, company or office', reference: 'Account or policy number', nominee: 'Nominee', where: 'Where the papers are', contact: 'Whom to contact', note: 'Instructions' };
export const missing = (e: Draft & { kind?: string }): Field[] => (e.kind === 'instruction' ? [] : NEEDED[e.group].filter((f) => !e[f]));

/** Someone's secret, not just the word: "password is in the locker" is fine. */
const SECRET = /(?<![\p{L}])(?:password|passcode|cvv|otp|(?:upi|atm|m|net ?banking)[ -]?pin|pin(?! ?code))(?![\p{L}])\s*(?:(?:number|no\.?)\s*)?(?:(?:is|hai|:|=|-)\s*(?!(?:in|with|at|kept|not|on|inside|under|safe)(?![\p{L}]))\S+|\d{3,})/iu;
export const hasSecret = (s: string) => SECRET.test(s);
/** Family only needs to recognise a bank account, so only its last 4 digits are kept. Policy numbers stay whole: a claim needs them. */
const reference = (s: string, group: Group) => (group === 'bank' && (s.match(/\d/g)?.length ?? 0) > 6 ? `ending ${s.replace(/\D/g, '').slice(-4)}` : s);

/** What there is, where, and whom to contact. Written by code: a model asked to do this said papers were at the agent's branch, which nobody had told it. */
export function overview(entries: Entry[]): string {
  const records = entries.filter((e) => e.kind === 'record');
  const notes = entries.length - records.length;
  const title = (e: Entry) => `${e.name}${e.institution ? ` (${e.institution})` : ''}`;
  const count = [records.length && `${records.length} ${records.length === 1 ? 'record' : 'records'}`, notes && `${notes} ${notes === 1 ? 'instruction' : 'instructions'}`].filter(Boolean).join(' and ');
  const places = records.filter((e) => e.where).map((e) => `${title(e)}: ${e.where}`);
  const unknown = records.filter((e) => !e.where).map(title);
  const contacts = records.filter((e) => e.contact).map((e) => `${title(e)}: ${e.contact}`);
  return [
    `${count || 'Nothing yet'}.`, records.length && `What there is: ${records.map(title).join(', ')}.`,
    places.length && `Where the papers are: ${places.join('; ')}.`, unknown.length && `Place not noted yet: ${unknown.join(', ')}.`, contacts.length && `Whom to contact: ${contacts.join('; ')}.`,
  ].filter(Boolean).join('\n');
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Records, permissions and history. Sends nothing and calls no model. */
export function createVault(opts: { today: () => Day; name: (id: string) => string; connected: (id: string) => string[] }) {
  const entries: Entry[] = [];
  const grants: Grant[] = [];
  const history: Event[] = [];
  /** Shared vaults someone has open now. Opening is what gets logged, so nothing is shown before it. */
  const open = new Set<string>();

  const log = (owner: string, what: string) => history.unshift({ owner, day: opts.today(), time: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), text: what });
  const mine = (owner: string) => entries.filter((e) => e.owner === owner);
  const grant = (owner: string, to: string) => (opts.connected(owner).includes(to) ? grants.find((g) => g.owner === owner && g.to === to) : undefined);
  const visible = (owner: string, to: string) => { const g = grant(owner, to); return g ? mine(owner).filter((e) => g.groups.includes(e.group)) : []; };
  const show = ({ owner, ...e }: Entry) => ({ ...e, missing: missing(e) });

  return {
    save(owner: string, input: Record<string, unknown>, file: Entry['file']) {
      const old = input.id ? entries.find((e) => e.owner === owner && e.id === input.id) : undefined;
      if (input.id && !old) throw new VaultProblem('That record is no longer there.');
      const kind = old?.kind ?? (input.kind === 'instruction' ? 'instruction' : 'record');
      const f = Object.fromEntries(FIELDS.map((k) => [k, text(input[k], k === 'note' ? 500 : 120)])) as Record<Field, string>;
      if (kind === 'instruction' ? !f.note : !f.name) throw new VaultProblem(kind === 'instruction' ? 'Write the instruction first.' : 'Say what it is, such as “Savings account”.');
      if (Object.values(f).some(hasSecret)) throw new VaultProblem('Please leave out passwords, PINs and OTPs. You can say where they are kept instead.');
      const group = isGroup(input.group) ? input.group : groupOf(Object.values(f).join(' '));
      const next = { ...f, group, reference: reference(f.reference, group) };
      if (old) Object.assign(old, next);
      else entries.push({ ...next, id: randomUUID(), owner, kind, file, day: opts.today() });
      log(owner, `You ${old ? 'changed' : 'added'} “${next.name || next.note.slice(0, 60)}”`);
    },
    remove(owner: string, id: unknown) {
      const i = entries.findIndex((e) => e.owner === owner && e.id === id);
      if (i < 0) return;
      const [gone] = entries.splice(i, 1);
      log(owner, `You removed “${gone.name || gone.note.slice(0, 60)}”`);
    },
    /** Returns true the first time, when the other person should be told. */
    share(owner: string, to: string, groups: unknown, files: unknown): boolean {
      if (!opts.connected(owner).includes(to)) throw new VaultProblem('Choose someone who has joined your home.');
      const chosen = Array.isArray(groups) ? (Object.keys(GROUPS) as Group[]).filter((g) => groups.includes(g)) : [];
      if (!chosen.length) throw new VaultProblem('Choose at least one group to share.');
      const old = grants.find((g) => g.owner === owner && g.to === to);
      const access = { groups: chosen, files: files === true };
      if (old) Object.assign(old, access);
      else grants.push({ owner, to, ...access, since: opts.today() });
      log(owner, `You ${old ? 'changed what' : 'gave'} ${opts.name(to)} ${old ? 'can see' : 'access'}: ${chosen.map((g) => GROUPS[g]).join(', ')}${access.files ? ', with documents' : ''}`);
      return !old;
    },
    revoke(owner: string, to: string) {
      const i = grants.findIndex((g) => g.owner === owner && g.to === to);
      if (i < 0) return;
      grants.splice(i, 1);
      open.delete(`${owner}:${to}`);
      log(owner, `You removed ${opts.name(to)}’s access`);
    },
    open(to: string, owner: string) {
      if (!grant(owner, to)) throw new VaultProblem('This is no longer shared with you.');
      open.add(`${owner}:${to}`);
      log(owner, `${opts.name(to)} opened your Legacy Summary`);
    },
    close(to: string, owner: string) { open.delete(`${owner}:${to}`); },
    /** May this person open this document? Someone else opening it is logged. */
    openFile(who: string, id: string): boolean {
      const e = entries.find((x) => x.file?.id === id);
      if (!e) return false;
      if (e.owner === who) return true;
      if (!grant(e.owner, who)?.files || !visible(e.owner, who).includes(e)) return false;
      log(e.owner, `${opts.name(who)} opened the document “${e.file!.name}”`);
      return true;
    },
    usesFile: (id: string) => entries.some((e) => e.file?.id === id),
    /** For questions in the chat: your own records, and those you may see. Never the numbers. */
    docs(who: string) {
      const say = (e: Entry) => [e.name, e.institution && `with ${e.institution}`, e.nominee && `nominee ${e.nominee}`, e.where && `papers: ${e.where}`, e.contact && `contact: ${e.contact}`, e.note].filter(Boolean).join(', ');
      return [who, ...grants.filter((g) => g.to === who).map((g) => g.owner)].flatMap((owner) => (owner === who ? mine(who) : visible(owner, who)).map((e) => ({ id: `vault:${e.id}`, from: owner, group: GROUPS[e.group], text: say(e) })));
    },
    logAnswer(who: string, ids: string[]) {
      for (const e of entries) if (e.owner !== who && ids.includes(`vault:${e.id}`)) log(e.owner, `${opts.name(who)} asked Aarohi about “${e.name || e.note.slice(0, 60)}”`);
    },
    view(who: string) {
      const own = mine(who);
      return {
        entries: own.map(show), overview: overview(own),
        contacts: grants.filter((g) => g.owner === who).map(({ to, groups, files, since }) => ({ id: to, name: opts.name(to), groups, files, since })),
        history: history.filter((h) => h.owner === who).slice(0, 50).map(({ owner, ...h }) => h),
        shared: grants.filter((g) => g.to === who && opts.connected(g.owner).includes(who)).map((g) => {
          const list = visible(g.owner, who);
          return { id: g.owner, name: opts.name(g.owner), ...(open.has(`${g.owner}:${who}`)
            ? { overview: overview(list), entries: list.map((e) => { const { missing, ...rest } = show(e); return { ...rest, file: g.files ? e.file : null, hasFile: !!e.file }; }) } : {}) };
        }),
      };
    },
  };
}

/** Reads labelled lines such as "Nominee: Seema Sharma". Free, and the fallback when Sarvam is off. */
export function simpleDraft(input: string, title: string): Draft {
  const after = (labels: string) => {
    const found = new RegExp(`^\\s*(?:${labels})\\s*(?:no\\.?|number)?\\s*[:\\-]\\s*(.+)$`, 'imu').exec(input)?.[1] ?? '';
    return text(found, 120);
  };
  const group = groupOf(`${title.replace(/[_.-]/g, ' ')} ${input}`);
  const place = /(?:stored|kept|lying|rakh[aei]\p{L}*)?\s*(?:in|at) (?:the |my )?((?:[\p{L}]+ ){0,3}(?:locker|almirah|cupboard|drawer|safe|file))/iu.exec(input)?.[1] ?? '';
  const known = /(?<![\p{L}])(LIC|SBI|HDFC(?: \w+)?|ICICI(?: \w+)?|Axis Bank|PNB|Post Office)(?![\p{L}])/u.exec(input)?.[1] ?? '';
  const name = { bank: 'Bank account', insurance: words('life|jeevan').test(input) ? 'Life insurance policy' : 'Insurance policy', investment: 'Investment', property: 'Property papers', legal: words('will|testament|wasiyat|वसीयत').test(input) ? 'Will' : 'Legal papers', other: title.replace(/\.\w+$/, '') }[group];
  return {
    group, name: text(name, 120), institution: after('insurer|company|bank|institution|fund house|insurance company') || known,
    reference: after('policy|account|folio|a/c|registration|reference|document'), nominee: after('nominee|nominee name'), where: after('papers|kept at|location|original') || text(place, 120), contact: after('agent|contact|advisor|branch|lawyer|executor'), note: '',
  };
}
