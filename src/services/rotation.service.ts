import { db } from './database/db.service';

export interface RotationRule {
  id: number;
  name: string;
  serving_id: number;
  serving_name: string;
  family: string | null;
  frequency: number;
  anchor_date: string;
  active: number;
  last_used: string | null;
  next_due: string;
  candidates: number;
}

export interface DueMeal {
  rotation_id: number;
  name: string;
  serving_id: number;
  serving_name: string;
  serving_valid_days: string;
  family: string | null;
  frequency: number;
  last_used: string | null;
  next_due: string;
  overdue: number;
  candidates: { meal_id: number; name: string; type_color: string | null }[];
}

const DAY = 86_400_000;
const toDay = (iso: string) => Date.parse(iso.slice(0, 10) + 'T00:00:00Z');
const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * A rule is fed by two sources at once: every active meal carrying the family
 * tag, plus the explicit rotation_meal rows of the old rules. Membership lives
 * here so the cycle counter and the candidate picker can never disagree.
 */
const MEMBERSHIP = `
  WITH member AS (
    SELECT r.id AS rotation_id, m.id AS meal_id
      FROM rotation r
      JOIN meal m ON m.archived_at IS NULL
                 AND ( m.family = r.family
                    OR m.id IN (SELECT meal_id FROM rotation_meal WHERE rotation_id = r.id) )
     WHERE r.archived_at IS NULL AND r.serving_id IS NOT NULL
  ),
  use AS (
    SELECT mem.rotation_id, MAX(mn.date) AS last_used
      FROM member mem
      JOIN rotation r ON r.id = mem.rotation_id
      JOIN menu_meal mm ON mm.meal_id = mem.meal_id
      JOIN menu mn      ON mn.id = mm.menu_id
                       AND mn.serving_id = r.serving_id
     GROUP BY mem.rotation_id
  )`;

class RotationService {
  async listRules(): Promise<RotationRule[]> {
    const rows = await db.select<Omit<RotationRule, 'next_due'>>(
      `${MEMBERSHIP}
       SELECT r.id, r.name, r.serving_id, s.name AS serving_name,
              r.family, r.frequency, r.anchor_date, r.active,
              u.last_used,
              (SELECT COUNT(*) FROM member mem WHERE mem.rotation_id = r.id) AS candidates
         FROM rotation r
         JOIN serving s ON s.id = r.serving_id
         LEFT JOIN use u ON u.rotation_id = r.id
        WHERE r.archived_at IS NULL
        ORDER BY r.name`,
    );
    return rows.map(r => ({ ...r, next_due: this.nextDue(r) }));
  }

  /** max(anchor, last placement of any member) + frequency. */
  private nextDue(r: { frequency: number; anchor_date: string; last_used: string | null }): string {
    const base = Math.max(toDay(r.anchor_date), toDay(r.last_used ?? r.anchor_date));
    return toIso(base + r.frequency * DAY);
  }

  async createRule(input: {
    name: string; family: string | null; frequency: number; anchorDate: string; servingId: number;
  }): Promise<number> {
    if (!input.name.trim()) throw new Error('Nom de règle requis.');
    if (!Number.isInteger(input.frequency) || input.frequency < 1)
      throw new Error('Fréquence invalide.');
    return db.withLock(async () => {
      const id = await db.nextId();
      const row = await db.executeReturning<{ id: number }>(
        `INSERT INTO rotation (id, name, family, frequency, anchor_date, serving_id, active)
         VALUES ($1, $2, $3, $4, $5, $6, 1) RETURNING id`,
        [id, input.name.trim(), input.family?.trim() || null, input.frequency, input.anchorDate, input.servingId],
      );
      if (!row) throw new Error('rotation: insert failed');
      return row.id;
    });
  }

  async setActive(id: number, active: boolean): Promise<void> {
    await db.withLock(() =>
      db.execute(`UPDATE rotation SET active = $1 WHERE id = $2`, [active ? 1 : 0, id]));
  }

  async archiveRule(id: number): Promise<void> {
    await db.withLock(() =>
      db.execute(`UPDATE rotation SET archived_at = $1, active = 0 WHERE id = $2`,
        [new Date().toISOString(), id]));
  }

  /** Active slots whose rolling cycle has come due as of `weekEnd`. */
  async dueSlots(weekEnd: string): Promise<DueMeal[]> {
    const today = toIso(Date.now());
    const rows = await db.select<{
      rotation_id: number; name: string; serving_id: number; serving_name: string;
      serving_valid_days: string; family: string | null; frequency: number;
      anchor_date: string; last_used: string | null;
    }>(
      `${MEMBERSHIP}
       SELECT r.id AS rotation_id, r.name, r.serving_id, s.name AS serving_name,
              s.valid_days AS serving_valid_days,
              r.family, r.frequency, r.anchor_date, u.last_used
         FROM rotation r
         JOIN serving s ON s.id = r.serving_id
         LEFT JOIN use u ON u.rotation_id = r.id
        WHERE r.archived_at IS NULL AND r.active = 1`,
    );

    const out: DueMeal[] = [];
    for (const r of rows) {
      const next_due = this.nextDue(r);
      // The slot must fall inside the displayed week, not necessarily today.
      if (toDay(weekEnd) < toDay(next_due)) continue;

      // Least-recently-served variant first, never-served on top: that is the
      // whole point of a family, so due-meals defaults to the right dish.
      const candidates = await db.select<{
        meal_id: number; name: string; type_color: string | null; last: string | null;
      }>(
        `SELECT m.id AS meal_id, m.name, mt.color AS type_color,
                (SELECT MAX(mn.date) FROM menu_meal mm
                   JOIN menu mn ON mn.id = mm.menu_id
                 WHERE mm.meal_id = m.id AND mn.serving_id = r.serving_id) AS last
           FROM rotation r
           JOIN meal m ON m.archived_at IS NULL
                      AND ( m.family = r.family
                         OR m.id IN (SELECT meal_id FROM rotation_meal WHERE rotation_id = r.id) )
           LEFT JOIN meal_type mt ON mt.id = m.meal_type_id
          WHERE r.id = $1
          ORDER BY (last IS NULL) DESC, last ASC, m.name`,
        [r.rotation_id],
      );
      if (candidates.length === 0) continue;

      out.push({
        rotation_id: r.rotation_id, name: r.name, serving_id: r.serving_id,
        serving_name: r.serving_name, serving_valid_days: r.serving_valid_days,
        family: r.family, frequency: r.frequency,
        last_used: r.last_used, next_due,
        overdue: Math.max(0, Math.round((toDay(today) - toDay(next_due)) / DAY)),
        candidates: candidates.map(c => ({ meal_id: c.meal_id, name: c.name, type_color: c.type_color })),
      });
    }
    return out.sort((a, b) => b.overdue - a.overdue);
  }
}
export const rotationService = new RotationService();
