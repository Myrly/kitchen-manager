export interface DaySlot {
  date: string;
  served: boolean;            // weekday in serving.valid_days
  card: MenuCard | null;      // null + served=true → empty card with + button
}
