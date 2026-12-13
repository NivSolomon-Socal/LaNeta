import { prisma } from "../lib/db";

/** Whether the user has this event saved (the card then offers "Quitar" instead of "Guardar"). */
export async function isEventSaved(userId: string, eventId: string): Promise<boolean> {
  const item = await prisma.telegramWatchlistItem.findUnique({
    where: { telegramUserId_eventId: { telegramUserId: userId, eventId } },
    select: { id: true },
  });
  return item !== null;
}
