import type { RewardTask } from '@/hooks/useRewards'

/**
 * Missions with no label or link in the client yet (the Caliente sign-up and first deposit
 * missions have no destination in the code or the old client), hidden from the missions grid
 * instead of showing as "Comenta en un evento" and doing nothing.
 */
export const HIDDEN_MISSION_TYPES = new Set(['caliente_signup', 'caliente_fd'])

export function visibleMissions(tasks: RewardTask[]): RewardTask[] {
  return tasks.filter((t) => !HIDDEN_MISSION_TYPES.has(t.type))
}
