import { describe, expect, it } from "vitest";
import { toCsv, type CsvColumn } from "./csv";

const columns: CsvColumn<{ v: unknown }>[] = [{ label: "v", value: (r) => r.v }];
const cell = (v: unknown) => toCsv([{ v }], columns).split("\n")[1];

describe("toCsv", () => {
  it("turns text a spreadsheet would run as a formula into plain text", () => {
    expect(cell('=HYPERLINK("http://evil","click")')).toBe(`"'=HYPERLINK(""http://evil"",""click"")"`);
    expect(cell("+1+2")).toBe("'+1+2");
    expect(cell("-2+3")).toBe("'-2+3");
    expect(cell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(cell("\t=1")).toBe("'\t=1");
    expect(cell("\r=1")).toBe(`"'\r=1"`);
  });

  it("leaves ordinary values, numbers, dates and JSON as they were", () => {
    expect(cell("Ana")).toBe("Ana");
    expect(cell("a=b")).toBe("a=b");
    expect(cell(-5)).toBe("-5");
    expect(cell(new Date("2026-12-08T00:00:00Z"))).toBe("2026-12-08T00:00:00.000Z");
    expect(cell({ x: 1 })).toBe('"{""x"":1}"');
    expect(cell(null)).toBe("");
  });
});
