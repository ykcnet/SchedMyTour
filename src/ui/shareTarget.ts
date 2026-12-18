/**
 * 從 Web Share Target 的查詢字串取出要匯入的文字內容。
 * manifest 的 share_target（method GET、action "./"）會把 title／text／url 帶到首頁查詢參數。
 */
export function sharedTextFromParams(search: string): string {
  const params = new URLSearchParams(search);
  const title = (params.get('title') ?? '').trim();
  const text = (params.get('text') ?? '').trim();
  const url = (params.get('url') ?? '').trim();

  const parts: string[] = [];
  if (text !== '') parts.push(text);
  if (url !== '' && !text.includes(url)) parts.push(url);
  if (parts.length === 0 && title !== '') parts.push(title);
  return parts.join('\n').trim();
}

/**
 * 清理分享標題：trim、移除「東京車站 - Google 地圖」這類尾綴。
 * 若清理後為空或只剩「Google 地圖／Google Maps」等無意義內容，回傳空字串（視為無標題）。
 */
export function cleanSharedTitle(raw: string): string {
  let title = raw.trim();
  if (title === '') return '';
  // 反覆移除尾綴，避免「東京車站 - Google 地圖 - Google 地圖」這類多重後綴
  let previous = '';
  while (previous !== title) {
    previous = title;
    title = title.replace(/\s*[-–—:：|·]\s*google\s*(maps|地圖|map)\s*$/i, '').trim();
  }
  if (/^google\s*(maps|地圖|map)$/i.test(title)) return '';
  return title;
}

/**
 * 從分享查詢參數取出（並清理）標題；無標題或標題無意義時回傳空字串。
 */
export function sharedTitleFromParams(search: string): string {
  const params = new URLSearchParams(search);
  return cleanSharedTitle(params.get('title') ?? '');
}
