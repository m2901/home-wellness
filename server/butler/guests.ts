/**
 * Private links that let someone in the family use their own phone. A link works once, for the first person who
 * presses Join. From then on only that phone can see or act for them, not even the page that invited them.
 */
import { randomBytes, randomUUID } from 'node:crypto';

type Place = { room: string; person: string };

export function createGuests() {
  const links = new Map<string, Place & { session?: string }>();
  const sessions = new Map<string, Place>();
  const away = (room: string) => [...sessions.values()].filter((s) => s.room === room).map((s) => s.person);
  return {
    /** A new link replaces an unused one. Null once they have joined: a second link would open their side to someone else. */
    link(room: string, person: string): string | null {
      if (away(room).includes(person)) return null;
      for (const [token, l] of links) if (l.room === room && l.person === person) links.delete(token);
      const token = randomBytes(24).toString('base64url');
      links.set(token, { room, person });
      return token;
    },
    look: (token: string) => links.get(token) ?? null,
    join(token: string): string | null {
      const l = links.get(token);
      if (!l || l.session) return null;
      l.session = randomUUID();
      sessions.set(l.session, { room: l.room, person: l.person });
      return l.session;
    },
    who: (session: string) => sessions.get(session) ?? null,
    /** Who is on their own phone. */
    away,
    end(room: string) {
      for (const map of [links, sessions]) for (const [id, x] of map) if (x.room === room) map.delete(id);
    },
  };
}
