export type DeepLink =
  | { kind: "event"; sport: string; eventId: string }
  | { kind: "channel"; channelShortId: string }
  | { kind: "channelPost"; channelShortId: string; postId: string }
  | { kind: "none" };

export function parseDeepLink(payload: string | undefined | null): DeepLink {
  if (!payload) return { kind: "none" };
  const e = /^e_([a-z]+)_([\w-]{1,80})$/.exec(payload);
  if (e) return { kind: "event", sport: e[1]!, eventId: e[2]! };
  const c = /^c_([A-Za-z0-9]{6,12})$/.exec(payload);
  if (c) return { kind: "channel", channelShortId: c[1]! };
  const cp = /^cp_([A-Za-z0-9]{6,12})_([\w-]{1,80})$/.exec(payload);
  if (cp) return { kind: "channelPost", channelShortId: cp[1]!, postId: cp[2]! };
  return { kind: "none" };
}

export function derivedAreaFromDeepLink(link: DeepLink): string {
  if (link.kind === "channel" || link.kind === "channelPost") return `tg:${link.channelShortId}`;
  return "tg";
}
