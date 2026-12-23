import { describe, expect, it } from 'vitest';
import type { NavigationProvider } from '../model/types';
import {
  gcj02ToBd09,
  NAVIGATION_PROVIDER_LABELS,
  navigationCoordUrl,
  navigationProviderLabel,
  navigationQueryUrl,
  navigationTransitUrl,
  normalizeNavigationProvider,
  wgs84ToBd09,
  wgs84ToGcj02,
} from './navigation';

const TOKYO = { lat: 35.6812, lng: 139.7671 };
const BEIJING = { lat: 39.9087, lng: 116.3975 };

describe('導航系統 URL 與座標轉換', () => {
  it('未設定或未知值回退 Google Maps；標籤正確', () => {
    expect(normalizeNavigationProvider(undefined)).toBe('google');
    expect(normalizeNavigationProvider('bad')).toBe('google');
    expect(normalizeNavigationProvider('amap')).toBe('amap');
    expect(normalizeNavigationProvider('baidu')).toBe('baidu');
    expect(NAVIGATION_PROVIDER_LABELS).toEqual({
      google: 'Google Maps',
      amap: '高德地圖',
      baidu: '百度地圖',
    });
    expect(navigationProviderLabel('amap')).toBe('高德地圖');
  });

  it('WGS84→GCJ02→BD09 轉換：中國境內有偏移、境外不變', () => {
    const gcj = wgs84ToGcj02(BEIJING);
    expect(gcj.lat).toBeCloseTo(39.9101, 3);
    expect(gcj.lng).toBeCloseTo(116.4037, 3);
    const bd = wgs84ToBd09(BEIJING);
    expect(bd.lat).toBeCloseTo(39.9165, 3);
    expect(bd.lng).toBeCloseTo(116.4102, 3);
    expect(gcj02ToBd09({ lat: 39.9101, lng: 116.4037 }).lat).toBeCloseTo(39.9165, 3);
    expect(wgs84ToGcj02(TOKYO)).toEqual(TOKYO);
    expect(wgs84ToBd09(TOKYO)).toEqual(TOKYO);
    // 台灣使用 WGS84，不做偏移
    const taipei = { lat: 25.033, lng: 121.5654 };
    expect(wgs84ToGcj02(taipei)).toEqual(taipei);
    expect(wgs84ToBd09(taipei)).toEqual(taipei);
  });

  it('文字查詢 URL：Google／高德／百度', () => {
    expect(navigationQueryUrl('google', '桃園國際機場')).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('桃園國際機場')}`,
    );
    expect(navigationQueryUrl('amap', '桃園國際機場')).toBe(
      `https://uri.amap.com/search?keyword=${encodeURIComponent('桃園國際機場')}&callnative=0`,
    );
    expect(navigationQueryUrl('baidu', '桃園國際機場')).toBe(
      `https://api.map.baidu.com/geocoder?address=${encodeURIComponent('桃園國際機場')}&output=html&src=webapp.schedmytour`,
    );
  });

  it('座標 URL：Google 原座標、高德轉 GCJ02、百度轉 BD09 並帶名稱', () => {
    expect(navigationCoordUrl('google', TOKYO, '淺草寺')).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('35.6812,139.7671')}`,
    );
    const amap = navigationCoordUrl('amap', BEIJING, '天安門');
    expect(amap).toContain('https://uri.amap.com/marker?position=');
    expect(amap).toContain('&name=%E5%A4%A9%E5%AE%89%E9%96%80&coordinate=gaode&callnative=0');
    expect(amap).toContain('116.403');
    expect(amap).toContain('39.910');
    const baidu = navigationCoordUrl('baidu', BEIJING, '天安門');
    expect(baidu).toContain('https://api.map.baidu.com/marker?location=');
    expect(baidu).toContain('39.916');
    expect(baidu).toContain('116.410');
    expect(baidu).toContain('coord_type=bd09ll');
  });

  it('大眾運輸路線 URL：Google／高德／百度', () => {
    const google = navigationTransitUrl('google', TOKYO, BEIJING);
    expect(google).toContain('https://www.google.com/maps/dir/?api=1&origin=');
    expect(google).toContain('travelmode=transit');

    const amap = navigationTransitUrl('amap', BEIJING, BEIJING, '住宿「飯店」', '天安門');
    expect(amap).toContain('https://uri.amap.com/navigation?from=');
    expect(amap).toContain('mode=bus');
    expect(amap).toContain('coordinate=gaode');
    expect(amap).toContain('callnative=0');

    const baidu = navigationTransitUrl('baidu', BEIJING, BEIJING, '住宿「飯店」', '天安門');
    expect(baidu).toContain('https://api.map.baidu.com/direction?origin=');
    expect(baidu).toContain('mode=transit');
    expect(baidu).toContain('coord_type=bd09ll');
    expect(baidu).toContain('src=webapp.schedmytour');

    const providers: NavigationProvider[] = ['google', 'amap', 'baidu'];
    for (const provider of providers) {
      expect(navigationTransitUrl(provider, TOKYO, BEIJING)).toMatch(/^https:\/\//);
    }
  });
});
