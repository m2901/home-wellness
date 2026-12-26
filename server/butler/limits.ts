/** What keeps a public link affordable: every paid request is counted first, for one visitor and for everyone. */
export type Limits = {
  /** Requests to Sarvam. */
  visitor: number; day: number;
  /** Photos, PDFs and Word files, which cost more. */
  visitorFiles: number; dayFiles: number;
};
export const NO_LIMITS: Limits = { visitor: Infinity, day: Infinity, visitorFiles: Infinity, dayFiles: Infinity };

export function createBudget(limits: Limits, today: () => string) {
  let day = today();
  let all = 0;
  let allFiles = 0;
  const refresh = () => { if (today() !== day) { day = today(); all = allFiles = 0; } };
  return {
    visitor() {
      let mine = 0;
      let myFiles = 0;
      const left = () => { refresh(); return mine < limits.visitor && all < limits.day; };
      return {
        left,
        /** False if nothing may be spent. */
        spend(): boolean { if (!left()) return false; mine++; all++; return true; },
        spendFile(): boolean {
          if (myFiles >= limits.visitorFiles || !left() || allFiles >= limits.dayFiles) return false;
          myFiles++; allFiles++; mine++; all++;
          return true;
        },
      };
    },
  };
}

/** One private room per visitor. Rooms nobody has used for a while are forgotten. */
export function createRooms<R>(opts: { max: number; idleMs: number; /** A full house may replace a room this idle. */ replaceMs: number; now: () => number; open: (id: string) => R; close: (room: R, id: string) => void }) {
  const rooms = new Map<string, { room: R; used: number }>();
  const drop = (id: string) => { const r = rooms.get(id); rooms.delete(id); if (r) opts.close(r.room, id); };
  return {
    /** Null when every room is in use. */
    get(id: string): R | null {
      const now = opts.now();
      const found = rooms.get(id);
      if (found && now - found.used < opts.idleMs) { found.used = now; return found.room; }
      for (const [other, r] of rooms) if (now - r.used >= opts.idleMs) drop(other);
      if (rooms.size >= opts.max) {
        const [oldest, r] = [...rooms].reduce((a, b) => (b[1].used < a[1].used ? b : a));
        if (now - r.used < opts.replaceMs) return null;
        drop(oldest);
      }
      const room = opts.open(id);
      rooms.set(id, { room, used: now });
      return room;
    },
    /** A room that is already open. Never opens one. */
    peek(id: string): R | null {
      const found = rooms.get(id);
      if (!found) return null;
      if (opts.now() - found.used >= opts.idleMs) { drop(id); return null; }
      found.used = opts.now();
      return found.room;
    },
    size: () => rooms.size,
  };
}

/** Removes the oldest entries, so a cache can't grow for ever. */
export function trim(cache: Map<string, unknown>, max: number) {
  for (const key of cache.keys()) { if (cache.size <= max) return; cache.delete(key); }
}
