/**
 * A cell that starts with one of these runs as a formula in a spreadsheet. Names come from other
 * people, so such a cell gets an apostrophe in front, which makes it plain text. The last four are
 * the full-width forms, which some programs treat the same way.
 */
const FORMULA = /^\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]|^[\t\r\n]/;

function toCell(value: string | number): string {
  if (typeof value === 'number') return String(value);
  const text = FORMULA.test(value) ? `'${value}` : value;
  return `"${text.replaceAll('"', '""')}"`;
}

/** The mark at the start tells Excel that the file is UTF-8. */
export const toCsv = (rows: (string | number)[][]) =>
  `\uFEFF${rows.map((row) => `${row.map(toCell).join(',')}\r\n`).join('')}`;
