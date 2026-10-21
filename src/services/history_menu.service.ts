import { SuggestedMeal } from "../types/menu/suggested-meal";
import { db } from "./database/db.service";

class MenuService {
  async suggestForDay(date: string): Promise<SuggestedMeal[]> {
    return db.select<SuggestedMeal>(
      `SELECT $1 AS day, m.id AS meal_id, m.name, mt.name AS type
       FROM rotation r
       JOIN meal m        ON m.id = r.meal_id AND m.archived_at IS NULL
       JOIN meal_type mt  ON mt.id = m.meal_type_id
       WHERE r.active = 1
         AND r.anchor_date <= $1
         AND (julianday($1) - julianday(r.anchor_date)) % r.frequency = 0
       ORDER BY mt.name`,
      [date]
    );
  }

  async suggestForRange(start: string, end: string): Promise<SuggestedMeal[]> {
    const days = this.dateRange(start, end).filter(this.isWeekday);
    if (days.length === 0) return [];

    const results = await Promise.all(days.map(d => this.suggestForDay(d)));
    return results.flat();
  }

  private dateRange(start: string, end: string): string[] {
    const out: string[] = [];
    const cur = new Date(start + 'T00:00:00Z');
    const stop = new Date(end + 'T00:00:00Z');
    while (cur <= stop) {
      out.push(cur.toISOString().slice(0, 10));
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    return out;
  }

  private isWeekday = (iso: string): boolean => {
    const dow = new Date(iso + 'T00:00:00Z').getUTCDay();
    return dow !== 0 && dow !== 6; // drop Sat/Sun
  };
}

export const menuService = new MenuService();
