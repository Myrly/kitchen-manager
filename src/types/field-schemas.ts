export interface Option {
  value: string | number;
  label: string;
}

export type FieldKind =
  | 'text'
  | 'number'
  | 'color'
  | 'select'
  | 'boolean'
  | 'date'
  | 'icon' // lucide icon name (symbol)
  | 'price'
  | 'multiselect';

export interface FieldConfig {
  key: string;
  label: string;
  kind: FieldKind;
  options?: () => Promise<Option[]>;
  createOption?: (name: string) => Promise<Option>;
  hideInTable?: boolean;
  hideInForm?: boolean;
  required?: boolean;
  /** number fields: decimal places for display */
  decimals?: number;
}

const containerSizeOptions = async (): Promise<Option[]> => [
  { value: '1/1', label: '1/1' },
  { value: '1/2', label: '1/2' },
  { value: '1/3', label: '1/3' },
];

// Lazy option sources so this file doesn't hard-import every service.
const opts = <T extends { id: number; name: string }>(
  fetcher: () => Promise<T[]>,
) => () => fetcher().then(rows => rows.map(r => ({ value: r.id, label: r.name })));

const createCulinaryGroupOption = async (name: string): Promise<Option> => {
  const { culinaryGroupService } = await import('../services/config/culinary-group.service');
  const id = await culinaryGroupService.create(name);
  return { value: id, label: name.trim() };
};

export const FIELD_SCHEMAS: Record<string, FieldConfig[]> = {
  // ─── CATALOGUE ───────────────────────────────────────────────
  meal_type: [
    { key: 'name',  label: 'Nom',          kind: 'text', required: true },
    { key: 'color', label: 'Couleur',      kind: 'color' },
  ],

  culinary_group: [
    { key: 'name', label: 'Nom', kind: 'text', required: true },
  ],

  meal: [
    { key: 'name',            label: 'Nom',            kind: 'text', required: true },
    { key: 'meal_type_id',    label: 'Type de repas',  kind: 'select', required: true,
      options: opts(() => import('../services/config/meal-type.service').then(m => m.mealTypeService.list())) },
    { key: 'culinary_group_id', label: 'Catégorie culinaire', kind: 'select',
      options: opts(() => import('../services/config/culinary-group.service').then(m => m.culinaryGroupService.list())),
      createOption: createCulinaryGroupOption },
    { key: 'delivery_height', label: 'Hauteur de livraison', kind: 'number', required: true },
    { key: 'family',          label: 'Famille (rotation)', kind: 'text' },
  ],

  allergen: [
    { key: 'name',                   label: 'Nom',                 kind: 'text', required: true },
    { key: 'symbol',                 label: 'Symbole',             kind: 'icon' },
    { key: 'color',                  label: 'Couleur',             kind: 'color' },
    { key: 'is_alternative_offered', label: 'Alternative proposée', kind: 'boolean' },
  ],

  serving: [
    { key: 'name',          label: 'Nom',               kind: 'text', required: true },
    { key: 'current_price', label: 'Prix actuel (CHF)', kind: 'price' },
    { key: 'valid_days',    label: 'Jours de service',  kind: 'multiselect', required: true,
      options: async (): Promise<Option[]> => [
        { value: '1', label: 'Lun' },
        { value: '2', label: 'Mar' },
        { value: '3', label: 'Mer' },
        { value: '4', label: 'Jeu' },
        { value: '5', label: 'Ven' },
        { value: '6', label: 'Sam' },
        { value: '7', label: 'Dim' },
      ] },
  ],

  // serving_price is history/append-only → no CRUD table; skip schema.

  weight_group: [
    { key: 'name',       label: 'Nom',       kind: 'text', required: true },
    { key: 'multiplier', label: 'Multiplicateur', kind: 'number', decimals: 3 },
  ],

  site_chain: [
    { key: 'name',                 label: 'Nom',                  kind: 'text', required: true },
    { key: 'color',                label: 'Couleur',              kind: 'color' },
    { key: 'corresponding_fridge', label: 'Frigo correspondant',  kind: 'text' },
  ],

  site: [
    { key: 'group',    label: 'Groupe',    kind: 'text' },
    { key: 'delivery', label: 'Livraison', kind: 'text' },
    { key: 'place',    label: 'Lieu',      kind: 'text' },

    { key: 'chain_id', label: 'Liaison', kind: 'select', required: true, hideInTable: true,
      options: opts(() => import('../services/config/site.service').then(m => m.siteService.listChains())) },
    { key: 'weight_group_id', label: 'Groupe de poids', kind: 'select', required: true, hideInTable: true,
      options: opts(() => import('../services/config/site.service').then(m => m.siteService.listWeightGroups())) },

    { key: 'chain_name',        label: 'Chaîne',         kind: 'text', hideInForm: true, hideInTable: true },
    { key: 'weight_group_name', label: 'Groupe de poids', kind: 'text', hideInForm: true },

    { key: 'max_size', label: 'Taille max', kind: 'select', required: true,
      options: async (): Promise<Option[]> => [
        { value: '1/1', label: 'GN 1/1' },
        { value: '1/2', label: 'GN 1/2' },
        { value: '1/3', label: 'GN 1/3' },
      ] },
  ],


  container: [
    { key: 'name',     label: 'Nom',      kind: 'text', required: true },
    { key: 'size',     label: 'Format',   kind: 'select', required: true, options: containerSizeOptions },
    { key: 'height',   label: 'Hauteur',  kind: 'number', required: true },
    { key: 'formula',  label: 'Formule',  kind: 'number' },
  ],

  // meal_container is a join table → part of the meal editor, not its own table.

  meal_create: [
    { key: 'name', label: 'Nom', kind: 'text', required: true },
    { key: 'mealTypeId', label: 'Type de repas', kind: 'select', required: true,
      options: opts(() => import('../services/config/meal-type.service').then(m => m.mealTypeService.list())) },
    { key: 'culinaryGroupId', label: 'Catégorie culinaire', kind: 'select',
      options: opts(() => import('../services/config/culinary-group.service').then(m => m.culinaryGroupService.list())),
      createOption: createCulinaryGroupOption },
    { key: 'deliveryHeight', label: 'Hauteur (cm)', kind: 'number', required: true },
    { key: 'quantity', label: 'Quantité par personne — pour cette fois uniquement', kind: 'number' },
    { key: 'unit', label: 'Unité', kind: 'select', required: true,
      options: async (): Promise<Option[]> => [
        { value: 'weight', label: 'Poids (g)' },
        { value: 'count',  label: 'Pièces' },
      ] },
  ],
};
