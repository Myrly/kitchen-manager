import { db } from "./database/db.service";
import { User } from "../types/test/user";

class UserService {
  async getUsers(): Promise<User[]> {
    return db.select<User>('SELECT * FROM users');
  }

  async createUser(user: User): Promise<void> {
    await db.withLock(async () => {
      await db.execute(
        'INSERT INTO users (name, email) VALUES ($1, $2)',
        [user.name, user.email],
      );
    });
  }
}

export const userService = new UserService();
