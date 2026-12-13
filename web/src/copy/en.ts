/**
 * English copy dictionary + typed `t()` helper (redesign D3).
 * No i18n framework: every new UI string lands here behind a key, so
 * adding a locale later is mechanical. Registry labels live here too
 * (task 02). Keys are namespaced by surface (`api.*`, `theme.*`, …).
 * Parameters interpolate as `{name}` placeholders.
 */
export const en = {
  'api.ok': 'API OK',
  'api.connecting': 'API connecting…',
  'api.unreachable': 'API unreachable',
  'theme.label': 'Theme',
  'theme.light': 'Light',
  'theme.dark': 'Dark',
  'theme.auto': 'Auto',
  'settings.title': 'Settings',
  'device.thisDevice': 'This device',
  'device.online': 'online',
  'device.offline': 'offline',
  'device.queued': '{count} queued on this device',
  'device.otherTab': 'sync handled by another tab',
  'device.checking': 'Checking…',
} as const;

export type CopyKey = keyof typeof en;

export function t(key: CopyKey, params?: Record<string, string | number>): string {
  const template: string = en[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}
