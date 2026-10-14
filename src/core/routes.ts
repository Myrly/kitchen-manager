import { Route } from "../types/route";

export const ROUTES: Route[] = [
  { id: 'home', path: '/', component: 'page-home', label: 'Dashboard', icon: 'home' },
  { id: 'config', path: '/config', component: 'page-config', label: 'Configuration', icon: 'config' },
  { id: 'advanced-config', path: '/advanced-config', component: 'page-advanced-config', hidden: true },
  { id: 'production', path: '/production', component: 'page-production', label: 'Production', icon: 'production' },
  { id: 'production-sheet', path: '/production-sheet', component: 'page-production-sheet', hidden: true },
  { id: 'menu', path: '/menu', component: 'page-menu', label: 'Menu', icon: 'menu' },
  { id: 'stats', path: '/stats', component: 'page-stats', label: 'Statistiques', icon: 'stats' },
  // { id: 'config', path: '/config', component: 'page-config', label: 'Configuration', icon: 'config' },
];

export const DEFAULT_ROUTE: Route = ROUTES[0];
