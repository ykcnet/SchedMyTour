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
