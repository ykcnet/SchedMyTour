import { describe, expect, it } from 'vitest';
import { buildLodgingSearchLinks } from './lodgingLinks';

describe('訂房搜尋連結模板', () => {
  const base = {
    destinationName: '東京',
    checkIn: '2026-04-01',
    checkOut: '2026-04-04',
    travelers: 2,
    budgetPerNight: { amount: 5000, currency: 'TWD', },
  };

  it('Trip.com 為第一個連結，帶入目的地、日期與人數', () => {
    const links = buildLodgingSearchLinks(base);
    expect(links.map((l) => l.label)).toEqual(['Trip.com', 'Booking.com', 'Agoda', 'Google 住宿搜尋']);

    const tripLink = links[0]!;
    expect(tripLink.url).toBe(
      `https://www.trip.com/hotels/list?searchWord=${encodeURIComponent('東京')}&checkin=2026-04-01&checkout=2026-04-04&adult=2&children=0&crn=1`,
    );
  });

  it('Booking 與 Agoda 連結帶入目的地、日期與人數', () => {
    const links = buildLodgingSearchLinks(base);

    const booking = links.find((l) => l.label === 'Booking.com')!;
    expect(booking.url).toBe(
      `https://www.booking.com/searchresults.html?ss=${encodeURIComponent('東京')}&checkin=2026-04-01&checkout=2026-04-04&group_adults=2&no_rooms=1&group_children=0`,
    );

    const agoda = links.find((l) => l.label === 'Agoda')!;
    expect(agoda.url).toContain(`textToSearch=${encodeURIComponent('東京')}`);
    expect(agoda.url).toContain('checkIn=2026-04-01');
    expect(agoda.url).toContain('checkOut=2026-04-04');
    expect(agoda.url).toContain('adults=2');
    expect(agoda.url).toContain('rooms=1');
  });

  it('預算上限不影響連結（網站無通用參數），仍正常產生連結', () => {
    const withoutBudget = buildLodgingSearchLinks({ ...base, budgetPerNight: null });
    expect(withoutBudget).toEqual(buildLodgingSearchLinks(base));
  });

  it('目的地空白、日期無效或退房不晚於入住、人數無效時不產生連結', () => {
    expect(buildLodgingSearchLinks({ ...base, destinationName: '  ' })).toEqual([]);
    expect(buildLodgingSearchLinks({ ...base, checkIn: '2026-02-30' })).toEqual([]);
    expect(buildLodgingSearchLinks({ ...base, checkOut: '2026-04-01' })).toEqual([]);
    expect(buildLodgingSearchLinks({ ...base, checkOut: '2026-04-02', checkIn: '2026-04-03' })).toEqual([]);
    expect(buildLodgingSearchLinks({ ...base, travelers: 0 })).toEqual([]);
  });

  it('全部為 https 外部連結且不含 API 金鑰', () => {
    for (const link of buildLodgingSearchLinks(base)) {
      expect(link.url.startsWith('https://')).toBe(true);
      expect(link.url).not.toMatch(/key=|token=|api[_-]?key/i);
    }
  });
});
