import { Route } from "../shared/types/route";

export const ROUTES: Route[] = [
  { id: 'home', path: '/', component: 'page-home', label: 'Dashboard', icon: 'home' },
  { id: 'users', path: '/users', component: 'page-home', label: 'Users', icon: 'users' },
  { id: 'settings', path: '/settings', component: 'page-home', label: 'Settings', icon: 'settings' },
];

export const DEFAULT_ROUTE: Route = ROUTES[0];
