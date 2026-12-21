import { describe, expect, it } from 'vitest';
import { createDayTrip } from '../model/factories';
import { makeTrip } from '../test/fixtures';
import { safeBaseName, tripExportFileName } from './filenames';
import { buildMarkdown } from './markdown';

describe('Markdown 行程檔輸出', () => {
  it('包含標題、基本資訊、城市間交通與每日行程', () => {
    const trip = makeTrip();
    const md = buildMarkdown(trip);

    expect(md.startsWith('# 東京京都之旅\n')).toBe(true);
    expect(md).toContain('- 出發地：台北（Asia/Taipei）');
    expect(md).toContain('- 日期：2026-04-01 ～ 2026-04-05');
    expect(md).toContain('- 同行人數：2 人');
    expect(md).toContain('- 主要幣別：TWD');
    expect(md).toContain('- 總預算上限：30000 TWD');

    expect(md).toContain('## 城市間交通');
    expect(md).toContain('### 去程：台北 → 東京');
    expect(md).toContain('- 交通方式：飛機');
    expect(md).toContain(
      `- Google Maps 導航（出發）：https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('台北')}`,
    );
    expect(md).toContain(
      `- Google Maps 導航（抵達）：https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('東京')}`,
    );
    expect(md).toContain('- 出發：2026-04-01 05:00（Asia/Taipei）');
    expect(md).toContain('- 抵達：2026-04-01 08:00（Asia/Tokyo）');

    expect(md).toContain('## 每日行程');
    expect(md).toContain('### 2026-04-01（週三）— 東京');
    expect(md).toContain('1. **東京站**（09:00～11:00，停留 120 分鐘）');
    expect(md).toContain('2. **銀座**（11:16～12:46，停留 90 分鐘）');
    expect(md).toContain('Google Maps 導航：https://www.google.com/maps/search/?api=1&query=');
    expect(md).toContain('住宿：**東京站前飯店**（入住 2026-04-01 → 退房 2026-04-04）');
    expect(md).toContain('市區交通（合計約');
    expect(md).toContain('### 2026-04-02（週四）— 東京');
    expect(md).toContain('（本日未安排景點）');
    expect(md).toContain('住宿：**京都站前飯店**（入住 2026-04-04 → 退房 2026-04-05）');
  });

  it('包含住宿聯絡資訊、票價、開放時間、當日往返與實填交通', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.lodging!.address = '東京都千代田區';
    seg.lodging!.phone = '03-0000-0000';
    seg.lodging!.confirmationCode = 'CONF-1';
    seg.lodging!.notes = '含早餐';
    const p1 = seg.places[0]!;
    p1.ticketPrice = { amount: 500, currency: 'JPY' };
    p1.lastEntry = '20:00';
    p1.notes = '雷門\n第二行';
    p1.tags = ['寺廟', ' 美食 ', '寺廟'];
    p1.actualTravelToNextMinutes = 5;

    const md = buildMarkdown(trip);
    expect(md).toContain('- 地址：東京都千代田區');
    expect(md).toContain('- 電話：03-0000-0000');
    expect(md).toContain('- 訂位代號：CONF-1');
    expect(md).toContain('- 備註：含早餐');
    expect(md).toContain(
      `- Google Maps 導航：https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('35.6812,139.7671')}`,
    );
    expect(md).toContain('- 門票（每人）：500 JPY');
    expect(md).toContain('- 標籤：寺廟、美食');
    expect(md).toContain('- 開放時間：wed 09:00-21:00（最後入場 20:00）');
    expect(md).toContain('- 備註：雷門 第二行');
    expect(md).toContain('約 5 分鐘（實填）');

    seg.dayTrips.push(
      createDayTrip({
        segmentId: seg.id,
        date: '2026-04-02',
        mode: 'train',
        centerName: '鎌倉站',
        centerCoord: { lat: 35.3192, lng: 139.5504 },
        roundTripMinutes: 120,
      }),
    );
    const withDayTrip = buildMarkdown(trip);
    expect(withDayTrip).toContain('- 當日往返：鎌倉站（火車，半徑 不限，來回交通 120 分鐘）');

    seg.dayTrips[0]!.radiusKm = 3;
    expect(buildMarkdown(trip)).toContain('- 當日往返：鎌倉站（火車，半徑 3 km，來回交通 120 分鐘）');
  });

  it('導航系統選擇高德／百度時，城市交通、景點與住宿輸出改用該系統連結', () => {
    const amapTrip = makeTrip();
    amapTrip.navigationProvider = 'amap';
    const amapMd = buildMarkdown(amapTrip);
    expect(amapMd).toContain('- 高德地圖 導航（出發）：https://uri.amap.com/search?keyword=');
    expect(amapMd).toContain('- 高德地圖 導航（抵達）：https://uri.amap.com/search?keyword=');
    expect(amapMd).toContain('   - 高德地圖 導航：https://uri.amap.com/marker?position=');
    expect(amapMd).toContain('- 高德地圖 導航：https://uri.amap.com/marker?position=');
    expect(amapMd).not.toContain('Google Maps');

    const baiduTrip = makeTrip();
    baiduTrip.navigationProvider = 'baidu';
    const baiduMd = buildMarkdown(baiduTrip);
    expect(baiduMd).toContain('- 百度地圖 導航（出發）：https://api.map.baidu.com/geocoder?address=');
    expect(baiduMd).toContain('   - 百度地圖 導航：https://api.map.baidu.com/marker?location=');
    expect(baiduMd).toContain('- 百度地圖 導航：https://api.map.baidu.com/marker?location=');
    expect(baiduMd).not.toContain('Google Maps');
  });

  it('城市間交通與當日往返模式支援地鐵（捷運）', () => {
    const trip = makeTrip();
    trip.transfers[1]!.mode = 'metro';
    const md = buildMarkdown(trip);
    expect(md).toContain('- 交通方式：地鐵（捷運）');
    const seg = trip.segments[0]!;
    seg.dayTrips.push(
      createDayTrip({
        segmentId: seg.id,
        date: '2026-04-02',
        mode: 'metro',
        centerName: '上野站',
        centerCoord: { lat: 35.7141, lng: 139.7774 },
        radiusKm: 3,
        roundTripMinutes: 40,
      }),
    );
    expect(buildMarkdown(trip)).toContain('- 當日往返：上野站（地鐵（捷運），半徑 3 km，來回交通 40 分鐘）');
  });

  it('草稿 Transfer 標示未選；無城市間交通與無段行程仍可輸出', () => {
    const trip = makeTrip();
    trip.transfers[0]!.mode = null;
    expect(buildMarkdown(trip)).toContain('- 交通方式：草稿（未選）');

    trip.transfers = [];
    trip.segments = [];
    const md = buildMarkdown(trip);
    expect(md).toContain('（無城市間交通記錄）');
    expect(md).toContain('（尚無排程日）');
    expect(md.endsWith('\n')).toBe(true);
  });
});

describe('匯出檔名', () => {
  it('移除不合法檔名字元並把空白轉連字號', () => {
    expect(safeBaseName(' 東京/京都:2026? ')).toBe('東京京都2026');
    expect(safeBaseName('Tokyo Trip')).toBe('Tokyo-Trip');
    expect(safeBaseName('   ')).toBe('schedmytour');
    expect(tripExportFileName('東京京都五日', 'ics')).toBe('東京京都五日.ics');
    expect(tripExportFileName('東京京都五日', '.md')).toBe('東京京都五日.md');
  });
});
