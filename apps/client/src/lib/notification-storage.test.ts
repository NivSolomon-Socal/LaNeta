import { describe, expect, it } from "vitest";
import {
  loadUserNotifications,
  notificationsKey,
  removeLegacyNotifications,
  saveUserNotifications,
  type KeyValueStorage,
} from "./notification-storage";

function fakeStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe("notification storage", () => {
  it("keeps users separate", () => {
    const s = fakeStorage();
    saveUserNotifications(s, "a", [{ id: "1" }], 50);
    expect(loadUserNotifications(s, "a")).toEqual([{ id: "1" }]);
    expect(loadUserNotifications(s, "b")).toEqual([]);
    expect(notificationsKey("a")).not.toBe(notificationsKey("b"));
  });

  it("caps stored items", () => {
    const s = fakeStorage();
    saveUserNotifications(s, "a", [1, 2, 3], 2);
    expect(loadUserNotifications(s, "a")).toEqual([1, 2]);
  });

  it("returns [] for corrupt or non-array data", () => {
    const s = fakeStorage();
    s.setItem(notificationsKey("a"), "{bad");
    expect(loadUserNotifications(s, "a")).toEqual([]);
    s.setItem(notificationsKey("a"), '{"x":1}');
    expect(loadUserNotifications(s, "a")).toEqual([]);
  });

  it("removes the legacy shared key", () => {
    const s = fakeStorage();
    s.setItem("laneta_notifications", "[1]");
    removeLegacyNotifications(s);
    expect(s.getItem("laneta_notifications")).toBeNull();
  });
});
