import type { RewardTask, RewardsProgress, Station } from '@/hooks/useRewards'

/**
 * What /rewards shows while the rewards API isn't available (apps/api has no
 * /api/rewards/* routes until the rewards PRs are merged): laneta-server's default
 * stations and missions (prisma/seeds/rewardSeeds.js) for a user with 0 points, so the
 * page looks like the old deploy. Production values can differ (admins edit them); once
 * the API answers, its real data replaces this.
 */

const SEED_STATIONS: [name: string, description: string, pointsRequired: number, prizeName: string][] = [
  ['Estacion 1 · 100 MXN', 'Tarjeta de regalo de 100 MXN', 100, '100 MXN prepaid card'],
  ['Estacion 2 · 300 MXN', 'Tarjeta de regalo de 300 MXN', 300, '300 MXN prepaid card'],
  ['Estacion 3 · 1,000 MXN', 'Tarjeta de regalo de 1,000 MXN', 1000, '1,000 MXN prepaid card'],
  ['Estacion 4 · 5,000 MXN', 'Tarjeta de regalo de 5,000 MXN', 5000, '5,000 MXN prepaid card'],
  ['Estacion 5 · 10,000 MXN', 'Tarjeta de regalo de 10,000 MXN', 10000, '10,000 MXN prepaid card'],
]

// [type, name, description, points, maxPerUser, cooldownHours, isActive], in the seed's sortOrder.
const SEED_TASKS: [string, string, string, number, number | null, number | null, boolean][] = [
  ['referral', 'Referir un amigo', 'Invita a un amigo a unirse a Laneta', 1, null, null, false],
  ['email_reply', 'Responder un email', 'Responde a un email de Laneta', 0.5, 5, 24, true],
  ['feedback', 'Enviar feedback', 'Comparte tu opinion sobre Laneta', 0.1, 1, null, true],
  ['social_follow', 'Seguir en redes sociales', 'Sigue a Laneta en redes sociales', 0.1, 5, null, true],
  ['comment', 'Comentar en un evento', 'Publica un comentario en un evento deportivo', 0.01, null, 1, true],
  ['telegram_join', 'Unirse a Telegram', 'Unete a la comunidad de Laneta en Telegram', 0.1, 1, null, false],
  ['caliente_signup', 'Registrarse en Caliente', 'Crea una cuenta en Caliente', 3, 1, null, true],
  ['caliente_fd', 'Primer deposito en Caliente', 'Realiza tu primer deposito en Caliente', 5, 1, null, true],
]
// The seed's 9th mission, upload_post (50 pts), is left out: the deployed client doesn't show it.

export const FALLBACK_STATIONS: Station[] = SEED_STATIONS.map(([name, description, pointsRequired, prizeName], i) => ({
  id: `seed-station-${i + 1}`,
  name,
  description,
  pointsRequired,
  prizeName,
  prizeDetails: null,
  sortOrder: i,
  unlocked: false,
  status: 'locked',
  unlockedAt: null,
  claimedAt: null,
  fulfilledAt: null,
}))

const first = FALLBACK_STATIONS[0]!

export const FALLBACK_PROGRESS: RewardsProgress = {
  totalPoints: 0,
  stations: FALLBACK_STATIONS,
  nextStation: {
    id: first.id,
    name: first.name,
    pointsRequired: first.pointsRequired,
    pointsRemaining: first.pointsRequired,
    prizeName: first.prizeName,
  },
}

export const FALLBACK_TASKS: RewardTask[] = SEED_TASKS.map(([type, name, description, points, maxPerUser, cooldownHours, isActive]) => ({
  id: `seed-task-${type}`,
  type,
  name,
  description,
  points,
  maxPerUser,
  cooldownHours,
  completedCount: 0,
  isMaxed: false,
  isActive,
}))

/** Mission types whose action calls a rewards write API, so it's disabled while the API is missing. */
export const REWARDS_WRITE_TASK_TYPES = new Set(['telegram_join'])
