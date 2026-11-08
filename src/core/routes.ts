import { Route } from "../types/core/route";

export const ROUTES: Route[] = [
  { id: 'home', path: '/', component: 'page-home', label: 'Dashboard', icon: 'house' },
  { id: 'config', path: '/config', component: 'page-config', label: 'Configuration', icon: 'cog' },
  { id: 'settings', path: '/settings', component: 'page-settings', label: 'Paramètres', icon: 'settings' },
  { id: 'menus', path: '/menus', component: 'page-menus', label: 'Menus', icon: 'scroll-text' },
  { id: 'production', path: '/production', component: 'page-production', label: 'Production', icon: 'chef-hat' },
  { id: 'meals', path: '/meals', component: 'page-meals', label: 'Plats', icon: 'hamburger' },
];

export const DEFAULT_ROUTE: Route = ROUTES[0];
