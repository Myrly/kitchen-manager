export interface DaySlot {
  date: string;
  cards: { servingId: number; servingName: string; card: MenuCard | null }[];
}
