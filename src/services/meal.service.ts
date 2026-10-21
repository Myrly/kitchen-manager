import { db } from "./database/db.service";


class MealService {
  async list(): Promise<string[]> {
    return [''];
  }
}

export const mealService = new MealService();
