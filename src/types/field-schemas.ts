export type FieldKind = 'text' | 'number' | 'icon' | 'color' | 'select';

export interface FieldConfig {
  key: string;                 // property name on the record
  label: string;
  kind: FieldKind;
  /** select only: async or static option source */
  options?: () => Promise<{ value: string | number; label: string }[]>
            | { value: string | number; label: string }[];
  /** hide in the table but keep in the form (or vice-versa) */
  hideInTable?: boolean;
  hideInForm?: boolean;
  required?: boolean;
}

/** Per-entity registry. Add one entry per configurable type. */
export const FIELD_SCHEMAS: Record<string, FieldConfig[]> = {
  meal_type: [
    { key: 'name',  label: 'Nom',  kind: 'text', required: true },
    { key: 'color', label: 'Couleur', kind: 'color' },
  ],
  allergen: [
    { key: 'name',  label: 'Nom',  kind: 'text', required: true },
    { key: 'symbol', label: 'Symbole', kind: 'icon' },
    { key: 'color', label: 'Couleur', kind: 'color' },
  ],
};
