import { User } from "../types/test/user";
import Database from "@tauri-apps/plugin-sql";

class TestService {

  private db: Database | null = null;

  private async getDb(): Promise<Database> {
      if (!this.db) {
        this.db = await Database.load('sqlite:test.db');
      }
      return this.db;
    }

  async getUsers(): Promise<User[]> {
    try {
      const db: Database = await this.getDb();
      const users: User[] = await db.select<User[]>("SELECT * FROM users");
      return users;
    } catch (error) {
      console.error(error);
      return [];
    }
  }

  async addUser(): Promise<void> {
    try {
      const db: Database = await this.getDb();
      await db.execute("INSERT INTO users (name, email) VALUES ($1, $2)", ['Jake Peralta', 'jacob.peralta@nypd.gov']);
    } catch (error) {
      console.error(error);
    }
  }

}

export const testService = new TestService();
