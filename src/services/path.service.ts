import { Store } from "@tauri-apps/plugin-store";

const DB_PATH_KEY = 'db_path';
const DB_FILENAME = 'cuisine-du-parc.db';

class PathService {

  private _store: Store | null = null;

  private async getStore(): Promise<Store> {
    if (!this._store) {
      const { load } = await import('@tauri-apps/plugin-store');
      this._store = await load('settings.json', { autoSave: false });
    }
    return this._store;
  }

  /**
   * Get the saved DB path, or prompt the user to pick a folder.
   * Called once at app startup before DB init.
   */
  async resolveDbPath(): Promise<string> {
    const store = await this.getStore();
    const saved = await store.get<string>(DB_PATH_KEY);

    if (saved) {
      return saved;
    }

    return this.promptForFolder();
  }

  private async promptForFolder(): Promise<string> {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { join } = await import('@tauri-apps/api/path');

    const folder = await open({
      directory: true,
      multiple: false,
      title: 'Où enregistrer le fichier de base de donnée ?',
      defaultPath: await join(await import('@tauri-apps/api/path').then(m => m.homeDir()), 'Documents'),
    });

    if (!folder) {
      throw new Error('No folder selected. The app needs a location to store data.');
    }

    const dbPath = await join(folder, DB_FILENAME);
    const store = await this.getStore();
    await store.set(DB_PATH_KEY, dbPath);
    await store.save();

    return dbPath;
  }

  async changeDbLocation(): Promise<string> {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { join } = await import('@tauri-apps/api/path');

    const folder = await open({
      directory: true,
      multiple: false,
      title: 'Choisissez un nouvel emplacement pour le fichier de base de donnée.',
    });

    if (!folder) {
      throw new Error('No folder selected.');
    }

    const dbPath = await join(folder, DB_FILENAME);
    const store = await this.getStore();
    await store.set(DB_PATH_KEY, dbPath);
    await store.save();

    return dbPath;
  }

  async getDbPath(): Promise<string | undefined> {
    const store = await this.getStore();
    return store.get<string>(DB_PATH_KEY);
  }

  // private async validatePath(path: string): Promise<boolean> {
  //   try {
  //     const { exists } = await import('@tauri-apps/plugin-fs');
  //     return await exists(path);
  //   } catch {
  //     return false;
  //   }
  // }
}

export const pathService = new PathService();
