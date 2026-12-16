import type { Prisma } from "@laneta/db";

// What auth loads for every authenticated request (laneta-server attachUser select).
export const AUTH_USER_SELECT = {
  id: true,
  clerkId: true,
  email: true,
  firstName: true,
  lastName: true,
  imageUrl: true,
  role: true,
  isBanned: true,
  status: true,
  onboardingCompleted: true,
  phoneNumber: true,
  timeZone: true,
  clickId: true,
  network: true,
  createdAt: true,
  updatedAt: true,
  subscription: { select: { name: true, type: true } },
  preferences: {
    select: {
      amountToBet: true,
      timeToSpendMinutes: true,
      language: true,
      alerts: true,
      oddsAlerts: true,
      sportsAlerts: true,
      weeklyDigest: true,
      promotions: true,
      existingAccounts: true,
    },
  },
} satisfies Prisma.UserSelect;

export type AuthUser = Prisma.UserGetPayload<{ select: typeof AUTH_USER_SELECT }>;
