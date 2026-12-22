// The bridge may not load on a restricted network. Never silently turn a
// Telegram launch into a browser-only booking. The server always checks
// the signed string, including when it came directly from the launch fragment.
export function telegramSession(webApp, hash = '', nativeBridge = false) {
  const fragment = new URLSearchParams(hash.replace(/^#/, ''));
  const raw = fragment.getAll('tgWebAppData');
  const initData = typeof webApp?.initData === 'string' && webApp.initData
    ? webApp.initData : (raw.length === 1 ? raw[0] : '');
  const isTelegram = Boolean(initData || nativeBridge || [...fragment.keys()].some(key => key.startsWith('tgWebApp'))
    || (webApp?.platform && webApp.platform !== 'unknown'));
  // A start parameter only selects a view. Access is checked again by the API.
  const startParam = new URLSearchParams(initData).get('start_param') || fragment.get('tgWebAppStartParam') || '';
  return { initData, startParam, isDemo: !isTelegram };
}
