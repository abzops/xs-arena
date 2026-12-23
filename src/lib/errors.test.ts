import { describe, expect, it } from 'vitest';
import { errorMessage } from './errors';

describe('errorMessage', () => {
  it('shows XS rule messages as written', () => {
    expect(errorMessage({ message: 'XS402: Your XS Arena plan has ended.', code: '42501' })).toBe('Your XS Arena plan has ended.');
  });
  it('explains a refused settings / customer / snack change after the plan ends', () => {
    const m = errorMessage({ message: 'new row violates row-level security policy for table "centres"', code: '42501' });
    expect(m).toMatch(/plan has ended/);
  });
  it('keeps the plain permission message for other refusals', () => {
    expect(errorMessage({ message: 'permission denied for function x', code: '42501' })).toBe('You do not have permission to do this.');
  });
});
