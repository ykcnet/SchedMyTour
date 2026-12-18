import { describe, expect, it } from 'vitest';
import { cleanSharedTitle, sharedTextFromParams, sharedTitleFromParams } from './shareTarget';

describe('Web Share Target 查詢參數解析', () => {
  it('分享網頁（title + url、text 空）時取 url', () => {
    expect(
      sharedTextFromParams('?title=%E6%B7%BA%E8%8D%89%E5%AF%BA+-+Google+%E5%9C%B0%E5%9C%96&text=&url=https%3A%2F%2Fmaps.app.goo.gl%2Fabc'),
    ).toBe('https://maps.app.goo.gl/abc');
  });

  it('分享文字（text 內含 url）時不重複附加 url', () => {
    expect(
      sharedTextFromParams('?text=%E6%B7%BA%E8%8D%89%E5%AF%BA%0Ahttps%3A%2F%2Fmaps.app.goo.gl%2Fabc&url=https%3A%2F%2Fmaps.app.goo.gl%2Fabc'),
    ).toBe('淺草寺\nhttps://maps.app.goo.gl/abc');
  });

  it('text 與 url 各自存在時以換行合併', () => {
    expect(sharedTextFromParams('?text=hello&url=https%3A%2F%2Fexample.com')).toBe(
      'hello\nhttps://example.com',
    );
  });

  it('只有 title 時用 title；完全沒有內容時回傳空字串', () => {
    expect(sharedTextFromParams('?title=%E5%90%8D%E7%A8%B1')).toBe('名稱');
    expect(sharedTextFromParams('')).toBe('');
    expect(sharedTextFromParams('?text=%20%20&url=')).toBe('');
  });
});

describe('Web Share Target 標題解析', () => {
  it('title + text 短連結時取出標題（text 為短連結、無 url）', () => {
    expect(
      sharedTitleFromParams(
        '?title=%E6%9D%B1%E4%BA%AC%E8%BB%8A%E7%AB%99&text=https%3A%2F%2Fmaps.app.goo.gl%2F9kvju9AKYRXAMW15A',
      ),
    ).toBe('東京車站');
  });

  it('無 title 或空白 title 回傳空字串', () => {
    expect(sharedTitleFromParams('?text=https%3A%2F%2Fmaps.app.goo.gl%2Fabc')).toBe('');
    expect(sharedTitleFromParams('?title=%20%20&text=x')).toBe('');
    expect(sharedTitleFromParams('')).toBe('');
  });

  it('移除「 - Google 地圖／Google Maps」尾綴', () => {
    expect(sharedTitleFromParams('?title=%E6%9D%B1%E4%BA%AC%E8%BB%8A%E7%AB%99+-+Google+%E5%9C%B0%E5%9C%96')).toBe(
      '東京車站',
    );
    expect(cleanSharedTitle('東京車站 - Google Maps')).toBe('東京車站');
    expect(cleanSharedTitle('淺草寺 - Google 地圖')).toBe('淺草寺');
  });

  it('無意義標題（Google 地圖／Google Maps）視為無標題', () => {
    expect(sharedTitleFromParams('?title=Google+%E5%9C%B0%E5%9C%96')).toBe('');
    expect(cleanSharedTitle('Google Maps')).toBe('');
    expect(cleanSharedTitle('  - Google 地圖  ')).toBe('');
  });
});
