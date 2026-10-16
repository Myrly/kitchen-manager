import { User } from "../types/test/user";
import Database from "@tauri-apps/plugin-sql";

export class TestService {

  public static async getUsers(): Promise<User[]> {
    try {
      const db: Database = await Database.load("sqlite:test.db");
      const users: User[] = await db.select<User[]>("SELECT * FROM users");
      return users;
    } catch (error) {
      console.error(error);
      return [];
    }
  }

  public static async addUser(): Promise<void> {
    try {
      const db: Database = await Database.load("sqlite:test.db");
      await db.execute("INSERT INTO users (name, email) VALUES ($1, $2)", ['Jake Peralta', 'jacob.peralta@nypd.gov']);
    } catch (error) {
      console.error(error);
    }
  }

}
