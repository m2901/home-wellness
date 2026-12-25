export type DateParts = { day: string; month: string; year: string };

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const emptyDate: DateParts = { day: '', month: '', year: '' };

/** "1960-02-29" or "02-29" (year unknown) to form fields. */
export function toParts(value: string | null): DateParts {
  if (!value) return emptyDate;
  const [day, month, year = ''] = value.split('-').reverse();
  return { day, month, year };
}

/** Form fields to the API format. null = left blank, undefined = not a valid date. */
export function fromParts({ day, month, year }: DateParts): string | null | undefined {
  if (!day && !month && !year) return null;
  const [d, m] = [Number(day), Number(month)];
  const y = year ? Number(year) : 2000;
  if ((year && year.length !== 4) || y < 1900) return undefined;
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return undefined;
  if (year && date > new Date()) return undefined;
  const monthDay = `${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return year ? `${year}-${monthDay}` : monthDay;
}

export function formatDate(value: string) {
  const { day, month, year } = toParts(value);
  return `${Number(day)} ${MONTHS[Number(month) - 1]}${year ? ` ${year}` : ''}`;
}
