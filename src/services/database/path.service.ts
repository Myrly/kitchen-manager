import { appDataDir, join } from "@tauri-apps/api/path";

const DB_FILENAME = "cuisine-du-parc.db";

class PathService {
  async resolveDbPath(): Promise<string> {
    const dataDir = await appDataDir();
    return join(dataDir, DB_FILENAME);
  }
}

export const pathService = new PathService();
