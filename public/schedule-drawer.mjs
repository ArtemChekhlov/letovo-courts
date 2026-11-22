// Drag only the sheet's grab handle; scrolling the schedule remains native.
export function mountScheduleDrawer({sheet, handle, backdrop, isEnabled, onClose}) {
  let pointer = null, startY = 0, offset = 0, height = 0, timer = null, suppressUntil = 0, settling = false;
  const draw = (y) => {
    offset = Math.max(0, y);
    sheet.style.transform = `translateY(${offset}px)`;
    backdrop.style.opacity = String(Math.max(0, 1 - offset / Math.max(height, 1)));
  };
  function reset() {
    clearTimeout(timer);timer = null;
    const captured = pointer;pointer = null;settling = false;offset = 0;
    if (captured !== null) {try {handle.releasePointerCapture(captured);} catch {}}
    sheet.classList.remove('is-sheet-dragging', 'is-sheet-settling');
    sheet.style.removeProperty('transform');backdrop.style.removeProperty('opacity');
  }
  function settle(close) {
    settling = true;
    sheet.classList.remove('is-sheet-dragging');
    sheet.classList.add('is-sheet-settling');
    // A frame has already painted the dragged position; transition from there.
    draw(close ? height + 24 : 0);
    timer = setTimeout(() => {if (close) onClose();reset();}, 220);
  }
  handle.addEventListener('pointerdown', (event) => {
    if (!isEnabled() || pointer !== null || settling || event.isPrimary === false || event.button !== 0) return;
    pointer = event.pointerId;startY = event.clientY;offset = 0;height = sheet.getBoundingClientRect().height;
    sheet.classList.add('is-sheet-dragging');
    try {handle.setPointerCapture(pointer);} catch {}
    event.preventDefault();
  });
  handle.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointer) return;
    draw(event.clientY - startY);
    if (offset > 5) suppressUntil = Date.now() + 500;
    event.preventDefault();
  });
  function release(event) {
    if (event.pointerId !== pointer) return;
    const captured = pointer;pointer = null;
    try {handle.releasePointerCapture(captured);} catch {}
    if (event.type !== 'pointerup') {settle(false);return;}
    // Decide only after release. Tiny flicks never dismiss the sheet.
    settle(offset >= Math.min(180, Math.max(96, height * 0.28)));
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(name, release);
  handle.addEventListener('click', (event) => {
    if (event.detail !== 0 && Date.now() < suppressUntil) {event.preventDefault();event.stopImmediatePropagation();}
  }, true);
  return {reset};
}
