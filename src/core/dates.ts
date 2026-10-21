/** ISO-8601 week number of a date (civil week). */
export function isoWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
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
    return d.toISOString().slice(0, 10);
  });
}

/** School week = civil week shifted so that `schoolWeek1` civil week = school week 1. */
export function schoolWeek(civilWeek: number, schoolWeek1: number): number {
  const w = civilWeek - schoolWeek1 + 1;
  return w >= 1 ? w : w + 52; // wrap into previous school year
}

/** Monday of the given ISO (civil) week of a given year. */
export function mondayOfIsoWeek(year: number, week: number): Date {
  // Jan 4 is always in ISO week 1; back up to that week's Monday.
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const dow = jan4.getUTCDay() || 7; // ISO: Mon=1..Sun=7
  const week1Monday = new Date(jan4);
  week1Monday.setUTCDate(jan4.getUTCDate() - (dow - 1));
  const monday = new Date(week1Monday);
  monday.setUTCDate(week1Monday.getUTCDate() + (week - 1) * 7);
  monday.setHours(0, 0, 0, 0);
  return monday;
}
