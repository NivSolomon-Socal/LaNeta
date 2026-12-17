const KEY_PREFIX = 'laneta_notifications'

export interface KeyValueStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function notificationsKey(userId: string): string {
  return `${KEY_PREFIX}:${userId}`
}

export function loadUserNotifications<T>(storage: KeyValueStorage, userId: string): T[] {
  try {
    const raw = storage.getItem(notificationsKey(userId))
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveUserNotifications<T>(storage: KeyValueStorage, userId: string, items: T[], max: number) {
  try {
    storage.setItem(notificationsKey(userId), JSON.stringify(items.slice(0, max)))
  } catch {}
}

// Old builds stored everyone's notifications under one shared key; drop it so it can't leak.
export function removeLegacyNotifications(storage: KeyValueStorage) {
  try {
    storage.removeItem(KEY_PREFIX)
  } catch {}
}
