import { describe, expect, it } from 'vitest';
import { validateExportFile } from '../model/validate';
import { buildExportFile } from '../storage/export';
import { makeTrip } from '../test/fixtures';
import {
  addImportedPlaces,
  isMapsShortLink,
  parseCsv,
  parseIcs,
  parseImportFile,
  parseKml,
  parsePastedText,
  parsePastedTextResolvingShortLinks,
  resolveMapsShortLink,
} from './importPlaces';

describe('貼上文字或連結解析', () => {
  it('解析 Google Maps 連結（地名 + @lat,lng）、純座標與名稱+座標多行清單', () => {
    const text = [
      'https://www.google.com/maps/place/%E6%B7%BA%E8%8D%89%E5%AF%BA/@35.7148,139.7967,17z/data=!3m1!4b1',
      '35.6895, 139.6917',
      '東京鐵塔 35.6586, 139.7454',
      '銀座\t35.6717\t139.7650',
      'https://www.google.com/maps/search/?api=1&query=35.7101,139.8107',
      'https://maps.app.goo.gl/abc123',
      '這行沒有座標',
      '壞座標 95.0, 10.0',
      '',
    ].join('\n');

    const result = parsePastedText(text);
    expect(result.places).toEqual([
      { name: '淺草寺', coord: { lat: 35.7148, lng: 139.7967 } },
      { name: '地點 35.6895, 139.6917', coord: { lat: 35.6895, lng: 139.6917 } },
      { name: '東京鐵塔', coord: { lat: 35.6586, lng: 139.7454 } },
      { name: '銀座', coord: { lat: 35.6717, lng: 139.765 } },
      { name: '地圖地點', coord: { lat: 35.7101, lng: 139.8107 } },
    ]);
    expect(result.unparsed).toEqual([
      'https://maps.app.goo.gl/abc123',
      '這行沒有座標',
      '壞座標 95.0, 10.0',
    ]);
  });

  it('Google Maps !3d/!4d 座標與 + 編碼地名', () => {
    const url =
      'https://www.google.com/maps/place/Tokyo+Tower/@35.658,139.745,15z/data=!4m2!3m1!1s0x0:0x0!8m2!3d35.6586!4d139.7454';
    const result = parsePastedText(url);
    expect(result.places).toEqual([
      { name: 'Tokyo Tower', coord: { lat: 35.6586, lng: 139.7454 } },
    ]);
  });

  it('支援 URL 編碼的 %2C 座標（q=、@）', () => {
    const query = parsePastedText(
      'https://www.google.com/maps/search/?api=1&query=35.7101%2C139.8107',
    );
    expect(query.places).toEqual([
      { name: '地圖地點', coord: { lat: 35.7101, lng: 139.8107 } },
    ]);

    const place = parsePastedText(
      'https://www.google.com/maps/place/%E6%B7%BA%E8%8D%89%E5%AF%BA/@35.7148%2C139.7967,17z',
    );
    expect(place.places).toEqual([
      { name: '淺草寺', coord: { lat: 35.7148, lng: 139.7967 } },
    ]);
  });
});

describe('Google Maps 短連結展開', () => {
  it('isMapsShortLink 辨識三種短連結格式', () => {
    expect(isMapsShortLink('https://maps.app.goo.gl/abc123')).toBe(true);
    expect(isMapsShortLink('https://goo.gl/maps/xyz')).toBe(true);
    expect(isMapsShortLink('https://g.co/kgs/xyz')).toBe(true);
    expect(isMapsShortLink('https://www.google.com/maps/place/A/@35.7,139.7')).toBe(false);
    expect(isMapsShortLink('東京站 35.68, 139.76')).toBe(false);
  });

  it('非同步解析會以 resolver 展開短連結，同時保留其他行', async () => {
    const expanded =
      'https://www.google.com/maps/place/%E6%B7%BA%E8%8D%89%E5%AF%BA/@35.7148,139.7967,17z/data=!3m1!4b1';
    const result = await parsePastedTextResolvingShortLinks(
      ['https://maps.app.goo.gl/abc123', 'https://maps.app.goo.gl/fail', '東京站 35.6812, 139.7671', 'random text'].join('\n'),
      {
        resolveShortLink: async (url) => (url.endsWith('/abc123') ? expanded : null),
      },
    );
    expect(result.places).toEqual([
      { name: '淺草寺', coord: { lat: 35.7148, lng: 139.7967 } },
      { name: '東京站', coord: { lat: 35.6812, lng: 139.7671 } },
    ]);
    expect(result.unparsed).toHaveLength(2);
    expect(result.unparsed[0]).toContain('短連結無法自動展開');
    expect(result.unparsed[1]).toBe('random text');
  });

  it('短連結展開後沒有座標、未提供 resolver 或 resolver 丟錯時列在未解析', async () => {
    const noCoord = await parsePastedTextResolvingShortLinks('https://maps.app.goo.gl/x', {
      resolveShortLink: async () => 'https://www.google.com/maps/place/Somewhere/',
    });
    expect(noCoord.places).toEqual([]);
    expect(noCoord.unparsed[0]).toContain('短連結已展開但找不到座標');

    const noResolver = await parsePastedTextResolvingShortLinks('https://goo.gl/maps/x');
    expect(noResolver.unparsed[0]).toContain('短連結無法自動展開');

    const throws = await parsePastedTextResolvingShortLinks('https://g.co/kgs/x', {
      resolveShortLink: async () => {
        throw new Error('CORS');
      },
    });
    expect(throws.unparsed[0]).toContain('短連結無法自動展開');
  });

  it('resolveMapsShortLink 讀取重新導向後的最終網址；失敗回傳 null', async () => {
    const finalUrl = 'https://www.google.com/maps/place/A/@35.7,139.7';
    const okFetch = (async () => ({ url: finalUrl })) as unknown as typeof fetch;
    expect(await resolveMapsShortLink('https://maps.app.goo.gl/a', { fetchFn: okFetch })).toBe(finalUrl);

    const unchanged = (async () => ({ url: 'https://maps.app.goo.gl/a' })) as unknown as typeof fetch;
    expect(await resolveMapsShortLink('https://maps.app.goo.gl/a', { fetchFn: unchanged })).toBeNull();

    const empty = (async () => ({ url: '' })) as unknown as typeof fetch;
    expect(await resolveMapsShortLink('https://maps.app.goo.gl/a', { fetchFn: empty })).toBeNull();

    const failing = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    expect(await resolveMapsShortLink('https://maps.app.goo.gl/a', { fetchFn: failing })).toBeNull();

    const hanging = ((_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      })) as typeof fetch;
    expect(
      await resolveMapsShortLink('https://maps.app.goo.gl/a', { fetchFn: hanging, timeoutMs: 10 }),
    ).toBeNull();
  });
});

describe('短連結展開失敗時的分享標題備援', () => {
  const nameResolver = (place: { name: string; coord: { lat: number; lng: number }; notes: string }) =>
    async (title: string) => (title === place.name ? place : null);

  it('展開失敗＋有標題時以 nameResolver 建立景點，短連結不再留在 unparsed', async () => {
    const fallback = {
      name: '東京車站',
      coord: { lat: 35.6812, lng: 139.7671 },
      notes: '依分享標題定位：東京車站, 千代田区, 東京都, 日本',
    };
    const result = await parsePastedTextResolvingShortLinks(
      'https://maps.app.goo.gl/9kvju9AKYRXAMW15A',
      {
        resolveShortLink: async () => null,
        title: '東京車站',
        nameResolver: nameResolver(fallback),
      },
    );
    expect(result.places).toEqual([fallback]);
    expect(result.unparsed).toEqual([]);
  });

  it('fallback 查無資料（回 null）或丟錯時維持 unparsed 提示', async () => {
    const none = await parsePastedTextResolvingShortLinks('https://maps.app.goo.gl/x', {
      resolveShortLink: async () => null,
      title: '東京車站',
      nameResolver: async () => null,
    });
    expect(none.places).toEqual([]);
    expect(none.unparsed[0]).toContain('短連結無法自動展開');

    const throws = await parsePastedTextResolvingShortLinks('https://maps.app.goo.gl/x', {
      resolveShortLink: async () => null,
      title: '東京車站',
      nameResolver: async () => {
        throw new Error('network');
      },
    });
    expect(throws.places).toEqual([]);
    expect(throws.unparsed[0]).toContain('短連結無法自動展開');
  });

  it('短連結成功展開時不呼叫 nameResolver', async () => {
    let called = false;
    const expanded =
      'https://www.google.com/maps/place/%E6%B7%BA%E8%8D%89%E5%AF%BA/@35.7148,139.7967,17z';
    const result = await parsePastedTextResolvingShortLinks('https://maps.app.goo.gl/ok', {
      resolveShortLink: async () => expanded,
      title: '淺草寺',
      nameResolver: async () => {
        called = true;
        return { name: '淺草寺', coord: { lat: 35.7, lng: 139.7 } };
      },
    });
    expect(called).toBe(false);
    expect(result.places).toEqual([{ name: '淺草寺', coord: { lat: 35.7148, lng: 139.7967 } }]);
    expect(result.unparsed).toEqual([]);
  });

  it('無 title 或無 nameResolver 時不呼叫備援，維持 unparsed', async () => {
    let called = false;
    const resolver = async (title: string) => {
      called = true;
      return { name: title, coord: { lat: 35.7, lng: 139.7 } };
    };

    const noTitle = await parsePastedTextResolvingShortLinks('https://maps.app.goo.gl/x', {
      resolveShortLink: async () => null,
      nameResolver: resolver,
    });
    expect(noTitle.places).toEqual([]);
    expect(noTitle.unparsed[0]).toContain('短連結無法自動展開');

    const noResolver = await parsePastedTextResolvingShortLinks('https://maps.app.goo.gl/x', {
      resolveShortLink: async () => null,
      title: '東京車站',
    });
    expect(noResolver.places).toEqual([]);
    expect(noResolver.unparsed[0]).toContain('短連結無法自動展開');

    expect(called).toBe(false);
  });
});

describe('KML 解析', () => {
  it('Point → 景點；無 Point 或座標無效列為未解析', () => {
    const kml = `<?xml version="1.0"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name><![CDATA[淺草寺]]></name><Point><coordinates>139.7967,35.7148,0</coordinates></Point></Placemark>
  <Placemark><name>沒有座標的地點</name></Placemark>
  <Placemark><name>壞座標</name><Point><coordinates>abc,def</coordinates></Point></Placemark>
</Document></kml>`;
    const result = parseKml(kml);
    expect(result.places).toEqual([{ name: '淺草寺', coord: { lat: 35.7148, lng: 139.7967 } }]);
    expect(result.unparsed).toEqual(['沒有座標的地點（KML 無 Point 座標）', '壞座標（KML 座標無效）']);
  });

  it('解碼 XML entity；找不到 Placemark 時回報', () => {
    const kml = '<Placemark><name>A &amp; B</name><Point><coordinates>139.7,35.7</coordinates></Point></Placemark>';
    expect(parseKml(kml).places[0]).toEqual({ name: 'A & B', coord: { lat: 35.7, lng: 139.7 } });
    expect(parseKml('<kml></kml>').unparsed).toEqual(['KML 中找不到 Placemark']);
  });
});

describe('CSV 解析', () => {
  it('支援 BOM、中文與英文欄名別名、引號逗號與換行', () => {
    const csv = '\uFEFF名稱,緯度,經度\r\n"淺草寺, 本堂",35.7148,139.7967\r\n東京站,35.6812,139.7671\r\n';
    const result = parseCsv(csv);
    expect(result.error).toBeUndefined();
    expect(result.places).toEqual([
      { name: '淺草寺, 本堂', coord: { lat: 35.7148, lng: 139.7967 } },
      { name: '東京站', coord: { lat: 35.6812, lng: 139.7671 } },
    ]);
    expect(result.unparsed).toEqual([]);

    const aliases = parseCsv('Title,Latitude,LON\nX,35.1,139.2\n');
    expect(aliases.places).toEqual([{ name: 'X', coord: { lat: 35.1, lng: 139.2 } }]);
  });

  it('缺座標的列列為未解析；缺必要欄位時回報錯誤', () => {
    const missingCoord = parseCsv('name,lat,lng\nA,35.1,139.2\nB,,\nC,abc,139.2\n');
    expect(missingCoord.places).toEqual([{ name: 'A', coord: { lat: 35.1, lng: 139.2 } }]);
    expect(missingCoord.unparsed).toEqual(['B,,', 'C,abc,139.2']);

    const badHeader = parseCsv('foo,bar\n1,2\n');
    expect(badHeader.places).toEqual([]);
    expect(badHeader.error).toContain('CSV 需包含名稱與經緯度欄位');
    expect(badHeader.unparsed).toEqual(['1,2']);

    expect(parseCsv('').error).toBe('CSV 是空的');
  });
});

describe('ICS 解析', () => {
  it('含 GEO 的事件建立景點並把時間、地點寫入備註；折行與跳脫字元正確處理', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'SUMMARY:淺草寺\\, 本堂',
      'DTSTART;TZID=Asia/Tokyo:20260401T090000',
      'DTEND;TZID=Asia/Tokyo:20260401T110000',
      'LOCATION:東京都台東區',
      'GEO:35.7148;139.7967',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const result = parseIcs(ics);
    expect(result.places).toEqual([
      {
        name: '淺草寺, 本堂',
        coord: { lat: 35.7148, lng: 139.7967 },
        notes: '時間：2026-04-01 09:00–2026-04-01 11:00；地點：東京都台東區',
      },
    ]);
    expect(result.unparsed).toEqual([]);
  });

  it('無 GEO 的事件不自動建立景點，列在未解析清單', () => {
    const ics = [
      'BEGIN:VEVENT',
      'SUMMARY:沒有座標的',
      ' 活動',
      'DTSTART:20260402T080000Z',
      'LOCATION:Somewhere',
      'END:VEVENT',
    ].join('\n');
    const result = parseIcs(ics);
    expect(result.places).toEqual([]);
    expect(result.unparsed).toEqual([
      '沒有座標的活動（無座標：2026-04-02 08:00 UTC，Somewhere）',
    ]);
  });

  it('找不到 VEVENT 時回報', () => {
    expect(parseIcs('BEGIN:VCALENDAR\nEND:VCALENDAR').unparsed).toEqual(['ICS 中找不到 VEVENT']);
  });
});

describe('檔案格式分派與加入候選池', () => {
  it('依副檔名分派；不支援的格式回報錯誤', () => {
    expect(parseImportFile('a.csv', 'name,lat,lng\nA,35,139').places).toHaveLength(1);
    expect(parseImportFile('a.ics', 'BEGIN:VEVENT\nSUMMARY:X\nGEO:35;139\nEND:VEVENT').places).toHaveLength(1);
    expect(parseImportFile('a.kml', '<Placemark><name>K</name><Point><coordinates>139,35</coordinates></Point></Placemark>').places).toHaveLength(1);
    const unsupported = parseImportFile('a.txt', 'hello');
    expect(unsupported.places).toEqual([]);
    expect(unsupported.error).toContain('不支援的檔案格式');
  });

  it('匯入的景點進入指定段候選池（未分配）並保留備註', () => {
    const trip = makeTrip();
    const seg = trip.segments[0]!;
    const beforeCount = seg.places.length;
    const parsed = parseIcs(
      'BEGIN:VEVENT\nSUMMARY:新景點\nDTSTART:20260401T100000\nLOCATION:東京\nGEO:35.7;139.7\nEND:VEVENT',
    );
    const { trip: updated, added } = addImportedPlaces(trip, seg.id, parsed.places, new Date('2026-05-01T00:00:00Z'));
    expect(added).toBe(1);
    const newPlaces = updated.segments[0]!.places;
    expect(newPlaces).toHaveLength(beforeCount + 1);
    const created = newPlaces[newPlaces.length - 1]!;
    expect(created).toMatchObject({
      segmentId: seg.id,
      name: '新景點',
      coord: { lat: 35.7, lng: 139.7 },
      assignedDate: null,
      order: null,
    });
    expect(created.notes).toContain('地點：東京');
    expect(updated.updatedAt).toBe('2026-05-01T00:00:00.000Z');
    expect(trip.segments[0]!.places).toHaveLength(beforeCount);
    expect(validateExportFile(buildExportFile([updated])).ok).toBe(true);
    expect(() => addImportedPlaces(trip, 'missing', parsed.places)).toThrow('找不到');
  });
});
