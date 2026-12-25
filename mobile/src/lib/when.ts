/** News is stored in the analyser's words, which may start in lowercase. */
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "Today, 9:30 AM", "Yesterday, 9:30 AM" or "12 Dec, 9:30 AM". */
export function when(at: number, now = new Date()) {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ago = Math.round((day(now) - day(date)) / 86_400_000);
  const label = ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${label}, ${time}`;
}
