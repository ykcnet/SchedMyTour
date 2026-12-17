import { diffDays, isValidLocalDate } from '../model/dates';
import type { Money } from '../model/types';
import type { SearchLink } from './searchLinks';

export interface LodgingSearchInput {
  destinationName: string;
  checkIn: string;
  checkOut: string;
  travelers: number;
  budgetPerNight?: Money | null;
}

interface LodgingLinkParams {
  destination: string;
  destinationEnc: string;
  checkIn: string;
  checkOut: string;
  adults: string;
  nights: string;
}

export interface LodgingLinkTemplate {
  label: string;
  url: (params: LodgingLinkParams) => string;
}

/** 訂房搜尋連結模板（集中設定，網站參數變動時只改這裡）；Trip.com 為主要常用網站 */
export const LODGING_LINK_TEMPLATES: LodgingLinkTemplate[] = [
  {
    label: 'Trip.com',
    url: (p) =>
      `https://www.trip.com/hotels/list?searchWord=${p.destinationEnc}&checkin=${p.checkIn}&checkout=${p.checkOut}&adult=${p.adults}&children=0&crn=1`,
  },
  {
    label: 'Booking.com',
    url: (p) =>
      `https://www.booking.com/searchresults.html?ss=${p.destinationEnc}&checkin=${p.checkIn}&checkout=${p.checkOut}&group_adults=${p.adults}&no_rooms=1&group_children=0`,
  },
  {
    // Agoda 以地名搜尋需在首頁帶參數填入表單（沒有城市代碼時仍要按一次搜尋）
    label: 'Agoda',
    url: (p) =>
      `https://www.agoda.com/?textToSearch=${p.destinationEnc}&checkIn=${p.checkIn}&checkOut=${p.checkOut}&los=${p.nights}&rooms=1&adults=${p.adults}`,
  },
  {
    label: 'Google 住宿搜尋',
    url: (p) =>
      `https://www.google.com/travel/search?q=${encodeURIComponent(
        `${p.destination} ${p.checkIn} 到 ${p.checkOut} ${p.adults} 人 住宿`,
      )}`,
  },
];

/**
 * 產生訂房搜尋連結：帶入目的地、入住／退房日期與同行人數。
 * 每晚預算上限目前各網站沒有穩定通用的查詢參數，由 UI 提示使用者於網站手動篩選。
 */
export function buildLodgingSearchLinks(input: LodgingSearchInput): SearchLink[] {
  const destination = input.destinationName.trim();
  if (destination === '') return [];
  if (!isValidLocalDate(input.checkIn) || !isValidLocalDate(input.checkOut)) return [];
  if (input.checkOut <= input.checkIn) return [];
  if (!Number.isInteger(input.travelers) || input.travelers < 1) return [];

  const params: LodgingLinkParams = {
    destination,
    destinationEnc: encodeURIComponent(destination),
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    adults: String(input.travelers),
    nights: String(diffDays(input.checkIn, input.checkOut)),
  };
  return LODGING_LINK_TEMPLATES.map((template) => ({ label: template.label, url: template.url(params) }));
}
