export function safeBaseName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 60);
  return cleaned !== '' ? cleaned : 'schedmytour';
}

export function tripExportFileName(tripName: string, ext: string): string {
  return `${safeBaseName(tripName)}.${ext.replace(/^\./, '')}`;
}
