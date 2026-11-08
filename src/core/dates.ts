/** ISO-8601 week number of a date (civil week). */
export function isoWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

export function isoWeekYear(date: Date): number {
  const thursday = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = thursday.getUTCDay() || 7;
  thursday.setUTCDate(thursday.getUTCDate() + 4 - day);
  return thursday.getUTCFullYear();
}

/** Monday of the ISO week containing `date`. */
export function mondayOfWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay() || 7; // Mon=1..Sun=7
  d.setDate(d.getDate() - day + 1);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** The 7 ISO dates (YYYY-MM-DD) of the week starting at `monday`. */
export function weekDates(monday: Date): string[] {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(d.getDate() + i);
    return localDate(d);          // NOT toISOString(): that shifts to UTC
  });
}

/** Local calendar date as YYYY-MM-DD. The app's dates are calendar dates, not instants. */
export function localDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function formatFrenchDate(isoDate: string): string {
  const date = new Date(`${isoDate}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find(value => value.type === type)?.value ?? '';
  const weekday = part('weekday').replace(/\.$/, '');
  return `${weekday.charAt(0).toLocaleUpperCase('fr-FR')}${weekday.slice(1)}, ${part('day')} ${part('month')} ${part('year')}`;
}

/** School week = civil week shifted so that `schoolWeek1` civil week = school week 1. */
export function schoolWeek(civilWeek: number, schoolWeek1: number): number {
  const w = civilWeek - schoolWeek1 + 1;
  return w >= 1 ? w : w + 52; // wrap into previous school year
}

/** Monday of the given ISO (civil) week of a given year. */
export function mondayOfIsoWeek(year: number, week: number): Date {
  const jan4 = new Date(year, 0, 4);                       // always in ISO week 1
  const dow = jan4.getDay() || 7;                          // Mon=1..Sun=7
  const monday = new Date(year, 0, 4 - (dow - 1) + (week - 1) * 7);
  monday.setHours(0, 0, 0, 0);
  return monday;
}
