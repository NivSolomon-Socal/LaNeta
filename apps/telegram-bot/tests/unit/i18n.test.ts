import { describe, expect, it } from "vitest";
import { t } from "../../src/i18n";

describe("i18n", () => {
  it("returns the Spanish welcome", () => expect(t("welcome.title")).toContain("Bienvenido"));
  it("substitutes variables", () => expect(t("cta.bet", { provider: "Caliente" })).toContain("Caliente"));
  it("falls back to the key for an unknown one", () => expect(t("does.not.exist")).toBe("does.not.exist"));
  it("blanks a missing variable", () => expect(t("sport.empty", {})).toBe("No hay partidos próximos para ."));
});
