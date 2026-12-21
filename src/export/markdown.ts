import { formatMinutes } from '../model/dates';
import { normalizeTags } from '../model/tags';
import type { Trip } from '../model/types';
import { DAYTRIP_MODE_LABELS } from '../ui/dayTrip';
import { buildItineraryDays } from '../ui/itinerary';
import {
  navigationCoordUrl,
  navigationProviderLabel,
  navigationQueryUrl,
  normalizeNavigationProvider,
} from '../ui/navigation';
import { formatOpeningHoursText } from '../ui/places';

const NODE_LABELS: Record<string, string> = {
  outbound: '去程',
  'inter-segment': '段間移動',
  inbound: '回程',
  manual: '手動交通',
};

const MODE_LABELS: Record<string, string> = {
  plane: '飛機',
  hsr: '高鐵',
  train: '火車',
  bus: '巴士',
  metro: '地鐵（捷運）',
  other: '其他',
};

/** 產生結構化 Markdown 行程檔（方便備份、編輯與分享） */
export function buildMarkdown(trip: Trip): string {
  const lines: string[] = [];
  const provider = normalizeNavigationProvider(trip.navigationProvider);
  const navLabel = navigationProviderLabel(provider);

  lines.push(`# ${trip.name}`, '');
  lines.push(`- 出發地：${trip.origin.name}（${trip.origin.timezone}）`);
  lines.push(`- 日期：${trip.startDate} ～ ${trip.endDate}`);
  lines.push(`- 同行人數：${trip.travelers} 人`);
  lines.push(`- 主要幣別：${trip.primaryCurrency}`);
  if (trip.totalBudget !== undefined && trip.totalBudget !== null) {
    lines.push(`- 總預算上限：${trip.totalBudget} ${trip.primaryCurrency}`);
  }

  lines.push('', '## 城市間交通', '');
  if (trip.transfers.length === 0) lines.push('（無城市間交通記錄）');
  for (const transfer of trip.transfers) {
    lines.push(
      `### ${NODE_LABELS[transfer.nodeType] ?? transfer.nodeType}：${transfer.originName} → ${transfer.destinationName}`,
      '',
    );
    lines.push(`- 交通方式：${transfer.mode ? (MODE_LABELS[transfer.mode] ?? transfer.mode) : '草稿（未選）'}`);
    lines.push(`- 出發：${transfer.departure ? transfer.departure.replace('T', ' ') : '未填'}（${transfer.originTimezone}）`);
    lines.push(`- 抵達：${transfer.arrival ? transfer.arrival.replace('T', ' ') : '未填'}（${transfer.destinationTimezone}）`);
    if (transfer.originStation || transfer.destinationStation) {
      lines.push(`- 車站／機場：${transfer.originStation || '未填'} → ${transfer.destinationStation || '未填'}`);
    }
    if (transfer.serviceNumber) lines.push(`- 班次／航班：${transfer.serviceNumber}`);
    if (transfer.price) lines.push(`- 價格：${transfer.price.amount} ${transfer.price.currency}`);
    if (transfer.bookingRef) lines.push(`- 訂位代號：${transfer.bookingRef}`);
    if (transfer.notes) lines.push(`- 備註：${transfer.notes}`);
    const originQuery = (transfer.originStation || transfer.originName).trim();
    const destinationQuery = (transfer.destinationStation || transfer.destinationName).trim();
    if (originQuery !== '') lines.push(`- ${navLabel} 導航（出發）：${navigationQueryUrl(provider, originQuery)}`);
    if (destinationQuery !== '') {
      lines.push(`- ${navLabel} 導航（抵達）：${navigationQueryUrl(provider, destinationQuery)}`);
    }
    lines.push('');
  }

  lines.push('## 每日行程', '');
  const days = buildItineraryDays(trip);
  if (days.length === 0) lines.push('（尚無排程日）', '');

  for (const day of days) {
    lines.push(`### ${day.date}（週${day.weekday}）— ${day.segment.destinationName}`, '');
    if (day.dayTrip) {
      const roundTrip =
        typeof day.dayTrip.roundTripMinutes === 'number'
          ? `，來回交通 ${day.dayTrip.roundTripMinutes} 分鐘`
          : '';
      lines.push(
        `- 當日往返：${day.dayTrip.centerName}（${DAYTRIP_MODE_LABELS[day.dayTrip.mode]}，半徑 ${
          day.dayTrip.radiusKm == null ? '不限' : `${day.dayTrip.radiusKm} km`
        }${roundTrip}）`,
      );
    }
    if (day.places.length === 0) {
      lines.push('（本日未安排景點）');
    } else {
      lines.push('');
      day.places.forEach((item, index) => {
        const place = item.place;
        const timeText =
          item.arrivalMinutes !== null
            ? `${formatMinutes(item.arrivalMinutes)}${item.leaveMinutes !== null ? `～${formatMinutes(item.leaveMinutes)}` : ' 起'}`
            : '時間未定';
        const stayText =
          typeof place.stayMinutes === 'number' ? `停留 ${place.stayMinutes} 分鐘` : '停留時間未填';
        lines.push(
          `${index + 1}. **${place.name}**${place.mustVisit ? ' ★必去' : ''}（${timeText}，${stayText}）`,
        );
        const tags = normalizeTags(place.tags ?? []);
        if (tags.length > 0) lines.push(`   - 標籤：${tags.join('、')}`);
        lines.push(`   - ${navLabel} 導航：${navigationCoordUrl(provider, place.coord, place.name)}`);
        if (place.ticketPrice) {
          lines.push(`   - 門票（每人）：${place.ticketPrice.amount} ${place.ticketPrice.currency}`);
        }
        if (place.openingHours) {
          const hours = formatOpeningHoursText(place.openingHours).replace(/\n/g, '；');
          if (hours !== '') {
            lines.push(`   - 開放時間：${hours}${place.lastEntry ? `（最後入場 ${place.lastEntry}）` : ''}`);
          }
        } else if (place.lastEntry) {
          lines.push(`   - 最後入場：${place.lastEntry}`);
        }
        if (place.notes) lines.push(`   - 備註：${place.notes.replace(/\n/g, ' ')}`);
      });
    }

    if (day.legs.length > 0) {
      lines.push(
        '',
        `市區交通（合計約 ${Math.round(day.transitMinutes)} 分鐘，${day.estimateLegCount} 段估算；實填優先）：`,
      );
      for (const leg of day.legs) {
        lines.push(
          `- ${leg.fromLabel} → ${leg.toLabel}：約 ${Math.round(leg.minutesUsed)} 分鐘（${leg.isEstimate ? '粗估' : '實填'}）・直線 ${leg.distanceKm.toFixed(2)} km・${leg.mapsUrl}`,
        );
      }
    }

    if (day.lodging) {
      const lodging = day.lodging;
      lines.push('', `住宿：**${lodging.name}**（入住 ${lodging.checkIn} → 退房 ${lodging.checkOut}）`);
      if (lodging.address) lines.push(`- 地址：${lodging.address}`);
      if (lodging.phone) lines.push(`- 電話：${lodging.phone}`);
      if (lodging.confirmationCode) lines.push(`- 訂位代號：${lodging.confirmationCode}`);
      if (lodging.pricing) {
        lines.push(
          `- 價格：${lodging.pricing.amount} ${lodging.pricing.currency}（${lodging.pricing.mode === 'perNight' ? '每晚單價' : '整段總價'}）`,
        );
      }
      if (lodging.notes) lines.push(`- 備註：${lodging.notes}`);
      lines.push(`- ${navLabel} 導航：${navigationCoordUrl(provider, lodging.coord, lodging.name)}`);
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}
