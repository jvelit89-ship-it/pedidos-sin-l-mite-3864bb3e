import { describe, it, expect } from 'vitest';
import { requestedDeliveryDay, operationalDeliveryDay, normalizeDeliveryDayFilter, filterByDeliveryDay, getDeliveryDayCounts, groupByDeliveryDay, nextDeliveryDay, formatDeliveryDay } from './orderDeliveryDays';

const today = '2026-12-28';
const orders = [
  { id: 'future', delivery_date: '2026-12-30', created_at: '2026-12-27T03:00:00Z' },
  { id: 'old', delivery_date: '2026-12-27', created_at: '2026-12-26T03:30:00Z' },
  { id: 'today', delivery_date: '2026-12-28', created_at: '2026-12-26T03:00:00Z' },
  { id: 'unknown', delivery_date: null, created_at: '2026-12-28T03:30:00Z' },
  { id: 'tomorrow', delivery_date: '2026-12-29', created_at: '2026-12-28T23:59:00Z' },
  { id: 'also-today', delivery_date: '2026-12-28', created_at: '2026-12-28T23:39:00Z' },
];

describe('requested delivery calendar', () => {
  it('carries previous requested dates forward and preserves future dates', () => {
    expect(requestedDeliveryDay(orders[0])).toBe('2026-12-30');
    expect(filterByDeliveryDay(orders, today, today).map(o => o.id)).toEqual(['old', 'today', 'also-today']);
    expect(filterByDeliveryDay(orders, '2026-12-29', today).map(o => o.id)).toEqual(['tomorrow']);
    expect(filterByDeliveryDay(orders, '2026-12-30', today).map(o => o.id)).toEqual(['future']);
  });

  it('counts carried orders in today and keeps unscheduled orders explicit', () => {
    expect(operationalDeliveryDay(orders[1], today)).toBe(today);
    expect(requestedDeliveryDay(orders[1])).toBe('2026-12-27');
    expect(normalizeDeliveryDayFilter('2026-12-27', today)).toBe(today);
    expect(normalizeDeliveryDayFilter(null, today)).toBe(today);
    expect(filterByDeliveryDay(orders, 'unscheduled', today).map(o => o.id)).toEqual(['unknown']);
    expect(filterByDeliveryDay(orders, 'all', today)).toHaveLength(6);
    const counts = getDeliveryDayCounts(orders, today);
    expect(counts.byDate.get(today)).toBe(3);
    expect(counts.byDate.has('2026-12-27')).toBe(false);
    expect(counts.unscheduled).toBe(1);
    expect([...counts.byDate.values()].reduce((a,b) => a+b, 0) + counts.unscheduled).toBe(counts.total);
  });

  it('groups multiple dates in ascending order, with unscheduled last and no loss', () => {
    const groups = groupByDeliveryDay(orders, today);
    expect(groups.map(g => g.day)).toEqual([today, '2026-12-29', '2026-12-30', null]);
    expect(groups.flatMap(g => g.orders)).toHaveLength(orders.length);
    expect(groups[0].orders.map(o => o.id)).toEqual(['old', 'today', 'also-today']);
  });

  it('automatically carries unfinished orders forward on the next calendar day', () => {
    const next = '2026-12-29';
    expect(filterByDeliveryDay(orders, next, next).map(o => o.id)).toEqual(['old', 'today', 'tomorrow', 'also-today']);
    expect(getDeliveryDayCounts(orders, next).byDate.get(next)).toBe(4);
    expect(normalizeDeliveryDayFilter(today, next)).toBe(next);
  });

  it('supports dates across month and year boundaries without timezone drift', () => {
    expect(nextDeliveryDay('2026-12-31')).toBe('2027-01-01');
    expect(nextDeliveryDay('2028-02-28')).toBe('2028-02-29');
    expect(formatDeliveryDay('2026-12-28', 'es', true)).toMatch(/28.*diciembre.*2026/);
    expect(formatDeliveryDay('2026-12-28', 'en', true)).toMatch(/December 28, 2026/);
  });
});
