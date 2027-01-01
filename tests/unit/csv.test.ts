import { describe, expect, it } from 'vitest';
import { toCsv } from '../../src/modules/earnings/csv.ts';

const cell = (value: string | number) => toCsv([[value]]).slice(1, -2);

describe('toCsv', () => {
  it('quotes text and leaves numbers alone', () => {
    expect(toCsv([['a', 1.5], ['b "c", d', 0]])).toBe('\uFEFF"a",1.5\r\n"b ""c"", d",0\r\n'); // prettier-ignore
  });

  it('turns everything that looks like a formula into text', () => {
    for (const bad of [
      '=HYPERLINK("http://evil.example.com")',
      '+1',
      '-1',
      '@SUM(A1)',
      '  =1+1',
      '\t=1',
      '\rx',
      '\uFF1D1+1',
    ]) {
      expect(cell(bad)).toBe(`"'${bad.replaceAll('"', '""')}"`);
    }
    expect(cell('Anna-Maria = fine')).toBe('"Anna-Maria = fine"');
  });
});
