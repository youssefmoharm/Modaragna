import { WEEK } from './clock';
import type { Weekday } from './types';

export type View = 'day' | 'week' | 'month';
const noon = (d: string) => new Date(`${d}T12:00:00Z`);
export const addDays = (d: string, n: number) => new Date(noon(d).getTime() + n * 86_400_000).toISOString().slice(0, 10);
/** Days since the Saturday that starts the campus week. */
const sinceSaturday = (d: string) => (noon(d).getUTCDay() + 1) % 7;
export const weekdayOf = (d: string): Weekday => WEEK[sinceSaturday(d)]!;
export const isDay = (v?: string): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(noon(v).getTime()) && noon(v).toISOString().startsWith(v);

/** The dates a view shows and where its previous and next buttons go. A month is shown in whole weeks. */
export function period(view: View, date: string) {
  if (view === 'day') return { dates: [date], prev: addDays(date, -1), next: addDays(date, 1) };
  if (view === 'week') {
    const start = addDays(date, -sinceSaturday(date));
    return { dates: Array.from({ length: 7 }, (_, i) => addDays(start, i)), prev: addDays(date, -7), next: addDays(date, 7) };
  }
  const first = `${date.slice(0, 7)}-01`;
  const nextFirst = `${addDays(first, 31).slice(0, 7)}-01`;
  const start = addDays(first, -sinceSaturday(first));
  const last = addDays(nextFirst, -1);
  const end = addDays(last, 6 - sinceSaturday(last));
  const dates: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) dates.push(d);
  return { dates, prev: `${addDays(first, -1).slice(0, 7)}-01`, next: nextFirst };
}
