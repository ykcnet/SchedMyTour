import { isValidLocalDateTime } from '../model/dates';
import type { Transfer } from '../model/types';

export interface SearchLink {
  label: string;
  url: string;
}

interface LinkParams {
  origin: string;
  destination: string;
  date: string;
  dateCompact: string;
  originSlug: string;
  destinationSlug: string;
}

export interface LinkTemplate {
  label: string;
  url: (params: LinkParams) => string;
}

function slug(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '-');
}

export function buildLinkParams(
  originName: string,
  destinationName: string,
  departure: string | null,
): LinkParams | null {
  const origin = originName.trim();
  const destination = destinationName.trim();
  if (origin === '' || destination === '') return null;
  if (!departure || !isValidLocalDateTime(departure)) return null;
  const date = departure.slice(0, 10);
  return {
    origin,
    destination,
    date,
    dateCompact: date.replace(/-/g, ''),
    originSlug: encodeURIComponent(slug(origin)),
    destinationSlug: encodeURIComponent(slug(destination)),
  };
}

/** 航班搜尋連結模板（集中設定，網站參數變動時只改這裡） */
export const FLIGHT_LINK_TEMPLATES: LinkTemplate[] = [
  {
    label: 'Google Flights',
    url: (p) =>
      `https://www.google.com/travel/flights?q=${encodeURIComponent(
        `Flights from ${p.origin} to ${p.destination} on ${p.date}`,
      )}`,
  },
  {
    label: 'Skyscanner',
    url: (p) => `https://www.skyscanner.com/transport/flights/${p.originSlug}/${p.destinationSlug}/${p.dateCompact}/`,
  },
];

/** 各地區鐵路／巴士訂票連結模板；key 為目的地（或出發地）時區 */
export const REGION_BOOKING_TEMPLATES: Record<string, LinkTemplate[]> = {
  'Asia/Taipei': [
    { label: '台灣高鐵 訂票', url: () => 'https://www.thsrc.com.tw/' },
    { label: '台鐵 訂票', url: () => 'https://www.railway.gov.tw/' },
  ],
  'Asia/Tokyo': [
    { label: 'JR 東日本 えきねっと', url: () => 'https://www.eki-net.com/' },
    { label: 'JR 西日本 おでかけネット', url: () => 'https://www.jr-odekake.net/' },
    { label: '高速巴士（Kakuyasu Bus 比較預約）', url: () => 'https://www.kakuyasubus.jp/' },
  ],
};

export interface TransferSearchLinks {
  flight: SearchLink[];
  booking: SearchLink[];
}

/**
 * 依城市間交通節點產生外部搜尋／訂票連結（規格 4.2）。
 * 不呼叫任何 API；出發日期時間缺漏或無效時不產生航班連結。
 */
export function buildSearchLinks(transfer: Transfer): TransferSearchLinks {
  const params = buildLinkParams(transfer.originName, transfer.destinationName, transfer.departure);
  const flight: SearchLink[] = params
    ? FLIGHT_LINK_TEMPLATES.map((template) => ({ label: template.label, url: template.url(params) }))
    : [];

  const fallbackParams: LinkParams = params ?? {
    origin: transfer.originName,
    destination: transfer.destinationName,
    date: '',
    dateCompact: '',
    originSlug: '',
    destinationSlug: '',
  };
  const region =
    REGION_BOOKING_TEMPLATES[transfer.destinationTimezone] ??
    REGION_BOOKING_TEMPLATES[transfer.originTimezone] ??
    [];
  const booking: SearchLink[] = region.map((template) => ({
    label: template.label,
    url: template.url(fallbackParams),
  }));

  booking.push({
    label: 'Google 搜尋交通方式',
    url: `https://www.google.com/search?q=${encodeURIComponent(
      `${transfer.originName} → ${transfer.destinationName} 交通 訂票${params ? ` ${params.date}` : ''}`,
    )}`,
  });

  return { flight, booking };
}
