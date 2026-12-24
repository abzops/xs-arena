import { describe, expect, it } from 'vitest';
import { dateTimeEn, dateTimeMl, timeEn } from './endDates';

const LAST = '2027-01-02T23:59:59+05:30';   // CHAOS COMBAT: trial ends 31 Dec, last day 2 Jan
describe('plan-end notice dates (India time)', () => {
  const flat = (t: string) => t.replace(/\u00a0/g, ' ');
  it('English', () => expect(flat(dateTimeEn(LAST))).toBe('2 Jan, 11:59 pm'));
  it('Malayalam', () => expect(flat(dateTimeMl(LAST))).toBe('ജനുവരി 2, രാത്രി 11:59'));
  it('same instant in UTC gives the same India date', () => expect(flat(dateTimeEn('2027-01-02T18:29:59Z'))).toBe('2 Jan, 11:59 pm'));
  it('morning', () => expect(flat(dateTimeMl('2027-01-05T09:05:00+05:30'))).toBe('ജനുവരി 5, രാവിലെ 9:05'));
  it('"2 Jan" and "11:59 pm" never break', () => { expect(dateTimeEn(LAST)).toContain('2\u00a0Jan'); expect(timeEn(LAST)).toBe('11:59\u00a0pm'); });
});
