// https://core.telegram.org/bots/webapps — fullscreen requires Bot API 8.0+.
export function mountTelegramFullscreen(telegram, root, onLayout = () => {}) {
  if (!telegram) return;
  const expand = () => {try {telegram.expand?.();} catch {}};
  function sync() {
    for (const [prefix,insets] of [['safe-area',telegram.safeAreaInset],['content-safe-area',telegram.contentSafeAreaInset]]) {
      for (const side of ['top','bottom','left','right']) {
        const value = insets?.[side];
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) root.style.setProperty(`--tg-${prefix}-inset-${side}`,`${value}px`);
      }
    }
    root.dataset.telegramFullscreen = String(Boolean(telegram.isFullscreen));
    onLayout();
  }
  expand();
  for (const event of ['fullscreenChanged','safeAreaChanged','contentSafeAreaChanged','viewportChanged']) telegram.onEvent?.(event,sync);
  telegram.onEvent?.('fullscreenFailed',({error} = {}) => {if(error !== 'ALREADY_FULLSCREEN') expand();sync();});
  sync();
  // Request once at launch. Respect the user's choice if they later exit fullscreen.
  if (!telegram.isFullscreen && typeof telegram.requestFullscreen === 'function' && telegram.isVersionAtLeast?.('8.0')) {
    try {telegram.requestFullscreen();} catch {expand();}
  }
}
