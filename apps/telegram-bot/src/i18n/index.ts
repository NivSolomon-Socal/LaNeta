import es from "./locales/es.json";

const dict = es as Record<string, string>;

export function t(key: string, vars?: Record<string, string | number>): string {
  const template = dict[key];
  if (!template) return key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ""));
}
