import { describe, expect, it } from 'vitest';
import { limaDeliveryDate, resolveOnlineDeliveryDate } from '../../supabase/functions/public-online-order/delivery-date';

const now = new Date('2026-12-28T20:00:00Z');
describe('online delivery scheduling', () => {
  it('defaults to the current Lima date for older clients', () => {
    expect(resolveOnlineDeliveryDate(undefined, now)).toBe('2026-12-28');
    expect(resolveOnlineDeliveryDate(null, now)).toBe('2026-12-28');
  });
  it('preserves explicitly requested dates, including future days', () => {
    expect(resolveOnlineDeliveryDate('2026-12-28', now)).toBe('2026-12-28');
    expect(resolveOnlineDeliveryDate('2027-01-02', now)).toBe('2027-01-02');
  });
  it('rejects empty, past, malformed and impossible dates', () => {
    for (const input of ['', '2026-12-27', '2026-13-01', '2027-02-29', '2026-12-28T00:00:00Z', 20261228, {}]) {
      expect(resolveOnlineDeliveryDate(input, now)).toBeNull();
    }
    expect(resolveOnlineDeliveryDate('2028-02-29', now)).toBe('2028-02-29');
  });
  it('uses midnight in Peru rather than UTC midnight or the 22:30 cutoff', () => {
    expect(limaDeliveryDate(new Date('2026-12-29T03:40:00Z'))).toBe('2026-12-28');
    expect(limaDeliveryDate(new Date('2026-12-29T05:00:00Z'))).toBe('2026-12-29');
  });
});
