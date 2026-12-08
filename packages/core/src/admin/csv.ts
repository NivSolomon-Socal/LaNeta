export interface CsvColumn<Row> {
  label: string;
  value: (row: Row) => unknown;
}

/**
 * Text a spreadsheet would run as a formula (=, +, -, @, tab, carriage return
 * first). User-entered fields such as names land in admin exports, so such text
 * gets a leading ' and Excel or Sheets show it as plain text.
 * Numbers are left alone, so negative values stay numbers.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

function escape(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  let text = typeof value === "object" ? JSON.stringify(value) : String(value);
  if (typeof value === "string" && FORMULA_START.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Header row plus one line per row, as laneta-server's toCsv. */
export function toCsv<Row>(rows: readonly Row[], columns: readonly CsvColumn<Row>[]): string {
  const header = columns.map((c) => escape(c.label)).join(",");
  const lines = rows.map((row) => columns.map((c) => escape(c.value(row))).join(","));
  return [header, ...lines].join("\n");
}

/** e.g. "users-2026-12-07.csv". */
export function csvFilename(prefix: string, now = new Date()): string {
  return `${prefix}-${now.toISOString().slice(0, 10)}.csv`;
}
