import { describe, expect, it } from 'vitest';
import { createTrip } from '../model/factories';
import { makeTrip } from '../test/fixtures';
import { buildIcs, escapeIcsText, foldIcsLine } from './ics';

const NOW = new Date('2026-03-01T00:00:00Z');

function unfold(ics: string): string {
  return ics.replace(/\r\n /g, '');
}

describe('ICS 行事曆檔輸出', () => {
  it('VCALENDAR 標頭、CRLF 結尾與基本欄位', () => {
    const trip = makeTrip();
    const ics = buildIcs(trip, NOW);
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('VERSION:2.0');
    expect(ics).toContain('CALSCALE:GREGORIAN');
    expect(ics).toContain(`X-WR-CALNAME:${trip.name}`);
    expect(ics).toContain(`DTSTAMP:20260301T000000Z`);
    // 不得出現裸露的 LF
    const withoutCrlf = ics.replace(/\r\n/g, '');
    expect(withoutCrlf.includes('\n')).toBe(false);
  });

  it('城市間交通轉為 UTC 時間事件並附提醒', () => {
    const trip = makeTrip();
    const ics = unfold(buildIcs(trip, NOW));
    const outboundUid = `UID:${trip.id}-transfer-${trip.transfers[0]!.id}@schedmytour`;
    expect(ics).toContain(outboundUid);

    // 台北 05:00 = 2026-03-31T21:00Z；東京 08:00 = 2026-03-31T23:00Z
    const outboundBlock = ics.slice(ics.indexOf(outboundUid), ics.indexOf('END:VEVENT', ics.indexOf(outboundUid)));
    expect(outboundBlock).toContain('DTSTART:20260331T210000Z');
    expect(outboundBlock).toContain('DTEND:20260331T230000Z');
    expect(outboundBlock).toContain('SUMMARY:交通：台北 → 東京（飛機）');
    const outboundOriginUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('台北')}`;
    const outboundDestUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('東京')}`;
    expect(outboundBlock).toContain(`URL:${outboundDestUrl}`);
    expect(outboundBlock).toContain(`出發地 Google Maps 導航：${outboundOriginUrl}`);
    expect(outboundBlock).toContain(`抵達地 Google Maps 導航：${outboundDestUrl}`);
    expect(outboundBlock).toContain('BEGIN:VALARM');
    expect(outboundBlock).toContain('TRIGGER:-PT30M');

    // 段間 東京 4/4 09:00 = 00:00Z → 11:00 = 02:00Z
    const interUid = `UID:${trip.id}-transfer-${trip.transfers[1]!.id}@schedmytour`;
    const interBlock = ics.slice(ics.indexOf(interUid), ics.indexOf('END:VEVENT', ics.indexOf(interUid)));
    expect(interBlock).toContain('DTSTART:20260404T000000Z');
    expect(interBlock).toContain('DTEND:20260404T020000Z');
  });

  it('草稿或不完整的 Transfer 不產生事件', () => {
    const trip = makeTrip();
    trip.transfers[0]!.arrival = null;
    const ics = unfold(buildIcs(trip, NOW));
    expect(ics).not.toContain(`-transfer-${trip.transfers[0]!.id}@schedmytour`);
    expect(ics).toContain(`-transfer-${trip.transfers[1]!.id}@schedmytour`);
  });

  it('住宿以全天事件輸出（入住日到退房日，DTEND 為退房日）並帶聯絡資訊', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    seg.lodging!.address = '東京都千代田區';
    seg.lodging!.phone = '03-0000-0000';
    seg.lodging!.confirmationCode = 'CONF-1';
    const ics = unfold(buildIcs(trip, NOW));
    const uid = `UID:${trip.id}-lodging-${seg.lodging!.id}@schedmytour`;
    const block = ics.slice(ics.indexOf(uid), ics.indexOf('END:VEVENT', ics.indexOf(uid)));
    expect(block).toContain('DTSTART;VALUE=DATE:20260401');
    expect(block).toContain('DTEND;VALUE=DATE:20260404');
    expect(block).toContain('SUMMARY:住宿：東京站前飯店');
    expect(block).toContain('LOCATION:東京都千代田區');
    expect(block).toContain('電話：03-0000-0000');
    expect(block).toContain('訂位代號：CONF-1');
    const lodgingMapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('35.6812,139.7671')}`;
    expect(block).toContain(`URL:${lodgingMapsUrl}`);
    expect(block).toContain(`Google Maps 導航：${lodgingMapsUrl}`);
  });

  it('每日景點依預估時間輸出事件、附提醒與 Google 連結所需的座標描述', () => {
    const trip = makeTrip();
    const ics = unfold(buildIcs(trip, NOW));
    const p1 = trip.segments[0]!.places[0]!;
    const uid = `UID:${trip.id}-place-${p1.id}@schedmytour`;
    const block = ics.slice(ics.indexOf(uid), ics.indexOf('END:VEVENT', ics.indexOf(uid)));
    // 4/1 09:00–11:00 東京 = 00:00Z–02:00Z
    expect(block).toContain('DTSTART:20260401T000000Z');
    expect(block).toContain('DTEND:20260401T020000Z');
    expect(block).toContain('SUMMARY:景點：東京站');
    expect(block).toContain(
      `URL:https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('35.6812,139.7671')}`,
    );
    expect(block).toContain('BEGIN:VALARM');
  });

  it('缺少停留時間的景點以 60 分鐘預設輸出並註明', () => {
    const trip = makeTrip();
    const p1 = trip.segments[0]!.places[0]!;
    p1.stayMinutes = null;
    const ics = unfold(buildIcs(trip, NOW));
    const uid = `UID:${trip.id}-place-${p1.id}@schedmytour`;
    const block = ics.slice(ics.indexOf(uid), ics.indexOf('END:VEVENT', ics.indexOf(uid)));
    expect(block).toContain('DTSTART:20260401T000000Z');
    expect(block).toContain('DTEND:20260401T010000Z');
    expect(block).toContain('停留時間未填');
  });

  it('文字跳脫：反斜線、分號、逗號與換行', () => {
    expect(escapeIcsText('a,b;c\nd\\e')).toBe('a\\,b\\;c\\nd\\\\e');
    const trip = makeTrip();
    trip.segments[0]!.places[0]!.notes = '集合, 注意; 帶傘\n第二行\\結束';
    const ics = unfold(buildIcs(trip, NOW));
    expect(ics).toContain('集合\\, 注意\\; 帶傘\\n第二行\\\\結束');
  });

  it('長行折行：每行不超過 75 octets，續行以空白開頭，還原後内容完整', () => {
    const trip = makeTrip();
    const longName = '非常長的景點名稱'.repeat(10);
    trip.segments[0]!.places[0]!.name = longName;
    const ics = buildIcs(trip, NOW);
    const encoder = new TextEncoder();
    for (const line of ics.split('\r\n')) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(ics).toMatch(/\r\n /);
    expect(unfold(ics)).toContain(`SUMMARY:景點：${longName}`);
  });

  it('純函式折行邊界：75 bytes 不折、76 bytes 折行', () => {
    const line75 = 'x'.repeat(75);
    expect(foldIcsLine(line75)).toBe(line75);
    const folded = foldIcsLine(line75 + 'y');
    expect(folded).toBe(`${line75}\r\n y`);
  });

  it('沒有 segment 的單日行程也能產生合法日曆', () => {
    const trip = createTrip({
      name: '一日遊',
      originName: '台北',
      originTimezone: 'Asia/Taipei',
      startDate: '2026-04-01',
      endDate: '2026-04-01',
    });
    const ics = buildIcs(trip, NOW);
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).not.toContain('BEGIN:VEVENT');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('導航系統選擇高德／百度時，ICS 事件 URL 與描述改用該系統連結', () => {
    const amapTrip = makeTrip();
    amapTrip.navigationProvider = 'amap';
    const amapIcs = unfold(buildIcs(amapTrip, NOW));
    expect(amapIcs).toContain('出發地 高德地圖 導航：https://uri.amap.com/search?keyword=');
    expect(amapIcs).toContain('URL:https://uri.amap.com/search?keyword=');
    expect(amapIcs).toContain('高德地圖 導航：https://uri.amap.com/marker?position=');
    expect(amapIcs).not.toContain('Google Maps');

    const baiduTrip = makeTrip();
    baiduTrip.navigationProvider = 'baidu';
    const baiduIcs = unfold(buildIcs(baiduTrip, NOW));
    expect(baiduIcs).toContain('出發地 百度地圖 導航：https://api.map.baidu.com/geocoder?address=');
    expect(baiduIcs).toContain('URL:https://api.map.baidu.com/');
    expect(baiduIcs).toContain('百度地圖 導航：https://api.map.baidu.com/marker?location=');
    expect(baiduIcs).not.toContain('Google Maps');
  });

  it('城市間交通模式 metro 輸出地鐵（捷運）標籤', () => {
    const trip = makeTrip();
    trip.transfers[1]!.mode = 'metro';
    const ics = unfold(buildIcs(trip, NOW));
    const uid = `UID:${trip.id}-transfer-${trip.transfers[1]!.id}@schedmytour`;
    const block = ics.slice(ics.indexOf(uid), ics.indexOf('END:VEVENT', ics.indexOf(uid)));
    expect(block).toContain('交通：東京 → 京都（地鐵（捷運））');
  });
});
