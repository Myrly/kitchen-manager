import { html } from 'lit';

type StatusKind = 'menu' | 'production';

const STATUS_PRESENTATION: Record<StatusKind, Record<string, { label: string; classes: string }>> = {
  menu: {
    todo: { label: 'À faire', classes: 'bg-slate-100 text-slate-700' },
    doing: { label: 'En cours', classes: 'bg-amber-100 text-amber-800' },
    done: { label: 'Fait', classes: 'bg-green-100 text-green-800' },
  },
  production: {
    todo: { label: 'À produire', classes: 'bg-slate-100 text-slate-700' },
    ongoing: { label: 'En cours', classes: 'bg-amber-100 text-amber-800' },
    done: { label: 'Produit', classes: 'bg-green-100 text-green-800' },
    canceled: { label: 'Annulé', classes: 'bg-red-100 text-red-800' },
  },
};

export function statusBadge(status: string, kind: StatusKind = 'production') {
  const presentation = STATUS_PRESENTATION[kind][status]
    ?? { label: status, classes: 'bg-gray-100 text-gray-700' };
  return html`<span class="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${presentation.classes}">
    ${presentation.label}
  </span>`;
}

export function statusBadgeClasses(status: string, kind: StatusKind = 'production'): string {
  return STATUS_PRESENTATION[kind][status]?.classes ?? 'bg-gray-100 text-gray-700';
}
