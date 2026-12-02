import { parseChileanNumber } from './chilean-number';

// FR-H06 — table-driven: every accepted shape, every ambiguous shape, empties.
describe('parseChileanNumber (FR-H06)', () => {
  it.each([
    ['1234567', 1234567],
    ['1.234.567', 1234567],
    ['1.234.567,89', 1234567.89],
    ['1234567,89', 1234567.89],
    ['1.234', 1234],
    ['1.000', 1000],
    ['-1.000', -1000],
    ['-1.234.567,5', -1234567.5],
    ['0', 0],
    ['  1.234.567  ', 1234567],
    ['$1.234.567', 1234567],
    ['$ 1.234.567', 1234567],
    ['-$1.000', -1000],
    ['1 234 567', 1234567],
    [1234567, 1234567],
    [1.5, 1.5],
    [-3500, -3500],
  ])('%p → %p', (input, expected) => {
    expect(parseChileanNumber(input)).toEqual({ kind: 'ok', value: expected });
  });

  it.each([
    '1.5',
    '1.23',
    '1.2345',
    '1234567.89',
    '1,234,567',
    '12.34.567',
    '1.234.56',
    '.5',
    '1.',
    ',5',
    'abc',
    '1.234,',
    '--1',
    '1-',
  ])('%p → invalid (row error, never truncated)', (input) => {
    expect(parseChileanNumber(input)).toEqual({ kind: 'invalid', raw: input.trim() });
  });

  it('rejects non-finite numeric cells', () => {
    expect(parseChileanNumber(Number.NaN).kind).toBe('invalid');
    expect(parseChileanNumber(Number.POSITIVE_INFINITY).kind).toBe('invalid');
  });

  it.each([null, undefined, '', '   '])('%p → empty', (input) => {
    expect(parseChileanNumber(input)).toEqual({ kind: 'empty' });
  });
});
