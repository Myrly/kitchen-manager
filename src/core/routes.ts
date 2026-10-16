import { Route } from "../types/core/route";

export const ROUTES: Route[] = [
  { id: 'home', path: '/', component: 'page-home', label: 'Dashboard', icon: 'house' },
  { id: 'config', path: '/config', component: 'page-config', label: 'Configuration', icon: 'cog' },
  { id: 'advanced-config', path: '/advanced-config', component: 'page-advanced-config', hidden: true },
  { id: 'production', path: '/production', component: 'page-production', label: 'Production', icon: 'folder-kanban' },
  { id: 'production-sheet', path: '/production-sheet', component: 'page-production-sheet', hidden: true },
  { id: 'menu', path: '/menu', component: 'page-menu', label: 'Menu', icon: 'scroll-text' },
  { id: 'stats', path: '/stats', component: 'page-stats', label: 'Statistiques', icon: 'chart-pie' },
  { id: 'current-productions', path: '/current-productions', component: 'page-current-production', label: 'Productions actuelles', icon: 'calendar' },
];

export const DEFAULT_ROUTE: Route = ROUTES[0];
