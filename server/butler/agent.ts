import { z } from 'zod';

/** What a model sends back for one turn: tools it wants, or its closing words. */
export type Call = { id: string; name: string; args: string };
export type Turn = { text: string; calls: Call[] };
export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string };
export type ToolSpec = { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } };
export type Think = (messages: ChatMessage[], tools: ToolSpec[]) => Promise<Turn>;

/** Goes back to the model, so it can try something else. */
export class ToolError extends Error {}
export type Proposal = { /** What will happen, in full, for the person to judge. */ text: string; /** Words they may change first. */ draft?: string; warning?: string };
type Common<A> = { name: string; description: string; input: z.ZodType<A> };
/** Looks something up. Runs by itself. */
export type LookUp<A = any> = Common<A> & { kind: 'look'; label: (args: A) => string; run: (args: A) => Promise<string> };
/** Saves something or reaches someone. `run` is only ever called from yes(). */
export type Action<A = any> = Common<A> & { kind: 'act'; propose: (args: A) => Proposal; /** `draft`: the exact words the person saw, or their own. */
  run: (args: A, draft?: string) => { result: string; /** Wait for this conversation to end. */ waitFor?: string } };
export type Tool = LookUp | Action;

export type Step = { label: string; status: 'doing' | 'done' | 'asking' | 'no' | 'failed' };
export type State = 'working' | 'asking' | 'waiting' | 'done' | 'stopped';
export const LIMITS = { turns: 8, actions: 4, lookUps: 10 };
const CALLS_A_TURN = 4;

/**
 * The agent harness: the model picks a tool, code runs it, the model sees the
 * result and picks again. It pauses for a yes before every action, and stops at
 * fixed limits. It knows nothing about families or Sarvam.
 */
export function createTask(opts: {
  system: string; goal: string; tools: Tool[]; think: Think;
  /** Called on every change, to redraw. */
  changed: () => void;
  /** Shows a proposal. The answer comes back through yes() or no(). */
  ask: (p: Proposal) => void;
  /** The closing words, or null if it stopped early. */
  ended: (words: string | null, why?: 'limit' | 'failed' | 'person') => void;
}) {
  const messages: ChatMessage[] = [{ role: 'system', content: opts.system }, { role: 'user', content: opts.goal }];
  const specs = opts.tools.map((t): ToolSpec => {
    const { $schema, ...parameters } = z.toJSONSchema(t.input) as Record<string, unknown>;
    return { type: 'function', function: { name: t.name, description: t.description, parameters } };
  });
  const steps: Step[] = [];
  const seen = new Set<string>();
  const used = { turns: 0, actions: 0, lookUps: 0 };
  let state: State = 'working';
  let queue: Call[] = [];
  let pending: { call: Call; tool: Action; args: unknown; step: Step; draft?: string } | null = null;
  let waiting: { conv: string; call: Call; note: string } | null = null;

  const active = () => state !== 'done' && state !== 'stopped';
  const move = (to: State) => { state = to; opts.changed(); };
  const answer = (call: Call, content: string) => messages.push({ role: 'tool', tool_call_id: call.id, content: content.slice(0, 6000) });
  function end(words: string | null, why?: 'limit' | 'failed' | 'person') {
    if (!active()) return;
    for (const s of steps) if (s.status === 'doing' || s.status === 'asking') s.status = 'no';
    pending = null; waiting = null; queue = [];
    move(words === null ? 'stopped' : 'done');
    opts.ended(words, why);
  }

  /** Works until it needs a person, or finishes. */
  async function go(): Promise<void> {
    while (state === 'working') {
      const call = queue.shift();
      if (call) { await handle(call); continue; }
      if (used.turns >= LIMITS.turns) return end(null, 'limit');
      used.turns++;
      let turn: Turn;
      try {
        turn = await opts.think(messages, specs);
      } catch {
        return end(null, 'failed');
      }
      if (state !== 'working') return; // Stopped meanwhile.
      if (!turn.calls.length) return end(turn.text);
      const calls = turn.calls.slice(0, CALLS_A_TURN);
      messages.push({ role: 'assistant', content: turn.text || null, tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args } })) });
      queue = calls;
    }
  }

  async function handle(call: Call) {
    const tool = opts.tools.find((t) => t.name === call.name);
    if (!tool) return void answer(call, 'There is no such tool.');
    let args: unknown;
    try { args = tool.input.parse(JSON.parse(call.args || '{}')); } catch { return void answer(call, 'Those arguments don’t fit the tool. Check them and try again.'); }
    const key = `${tool.name} ${JSON.stringify(args)}`;
    if (seen.has(key)) return void answer(call, 'You have already done exactly this. Use the earlier result.');
    seen.add(key);
    if (tool.kind === 'look') {
      if (++used.lookUps > LIMITS.lookUps) return void answer(call, 'No look-ups are left. Finish with what you know.');
      const step: Step = { label: tool.label(args), status: 'doing' };
      steps.push(step);
      opts.changed();
      try { answer(call, await tool.run(args)); step.status = 'done'; } catch (why) {
        step.status = 'failed';
        answer(call, why instanceof ToolError ? why.message : 'That didn’t work.');
      }
      return opts.changed();
    }
    if (++used.actions > LIMITS.actions) return void answer(call, 'No actions are left. Finish now.');
    let proposal: Proposal;
    try { proposal = tool.propose(args); } catch (why) { return void answer(call, why instanceof ToolError ? why.message : 'That can’t be done.'); }
    const step: Step = { label: proposal.text, status: 'asking' };
    steps.push(step);
    pending = { call, tool, args, step, draft: proposal.draft };
    move('asking');
    opts.ask(proposal);
  }

  return {
    get state() { return state; },
    get active() { return active(); },
    get waitingFor() { return waiting?.conv ?? null; },
    view: () => ({ state, steps: steps.map((s) => ({ ...s })) }),
    start: go,
    /** The person agreed. The only place where an action runs. */
    async yes(draft?: string) {
      if (!pending || state !== 'asking') return;
      const { call, tool, args, step, draft: shown } = pending;
      pending = null;
      try {
        const { result, waitFor } = tool.run(args, draft ?? shown);
        step.status = 'done';
        if (draft) step.label += ' (with your changes)';
        const note = `The user agreed${draft ? `, with these words instead: “${draft}”` : ''}. ${result}`;
        if (waitFor) { waiting = { conv: waitFor, call, note }; return move('waiting'); }
        answer(call, note);
      } catch (why) {
        step.status = 'failed';
        answer(call, `The user agreed, but it didn’t work: ${(why as Error).message}`);
      }
      move('working');
      await go();
    },
    async no() {
      if (!pending || state !== 'asking') return;
      pending.step.status = 'no';
      answer(pending.call, 'The user said no. Don’t suggest this again. Carry on without it, or finish.');
      pending = null;
      move('working');
      await go();
    },
    /** The reply it was waiting for has come, or won't. */
    async replied(result: string) {
      if (!waiting) return;
      answer(waiting.call, `${waiting.note} ${result}`);
      waiting = null;
      move('working');
      await go();
    },
    stop: () => end(null, 'person'),
  };
}
export type Task = ReturnType<typeof createTask>;
