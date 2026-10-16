import { Route } from "../types/core/route";
import { ROUTES } from "./routes";

type Listener = (path: string) => void;

class RouterService {
  private listeners: Listener[] = [];
  private currentPath: string = '/';

  navigate(path: string): void {
    history.pushState(null, '', path);
    this.currentPath = path;
    // console.log('successfully navigated to ' + path)
    this.notify(path);
  }

  pwd(): string {
    return this.currentPath;
  }

  route(): Route {
    console.log(this.currentPath);
    return ROUTES.find(route => route.path === this.currentPath) || ROUTES[0];
  }

  onNavigate(callback: Listener) {
    this.listeners.push(callback);
    return () => { this.listeners = this.listeners.filter(listener => listener !== callback) }
  }

  private notify(path: string): void {
    this.listeners.forEach(callback => callback(path));
  }
}

export const router = new RouterService();
