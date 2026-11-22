// Drag the sheet header; controls and schedule scrolling remain native.
export function mountScheduleDrawer({sheet, handle, dragArea = handle, backdrop, isEnabled, onClose}) {
  let pointer = null, startY = 0, offset = 0, height = 0, timer = null, suppressUntil = 0, settling = false, entrance = [];
  const draw = (y) => {
    offset = Math.max(0, y);
    sheet.style.transform = `translateY(${offset}px)`;
    backdrop.style.opacity = String(Math.max(0, 1 - offset / Math.max(height, 1)));
  };
  function stopEntrance() {
    for (const animation of entrance) animation.cancel();
    entrance = [];
  }
  function enter() {
    reset();
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !sheet.animate) return;
    const options = {duration:300,easing:'cubic-bezier(.22,.75,.25,1)'};
    entrance = [sheet.animate([{transform:'translateY(100%)'},{transform:'translateY(0)'}],options),
      backdrop.animate([{opacity:0},{opacity:1}],{duration:260,easing:'ease-out'})];
  }
  function reset() {
    stopEntrance();
    clearTimeout(timer);timer = null;
    const captured = pointer;pointer = null;settling = false;offset = 0;
    if (captured !== null) {try {dragArea.releasePointerCapture(captured);} catch {}}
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
  dragArea.addEventListener('pointerdown', (event) => {
    if (!isEnabled() || pointer !== null || settling || event.isPrimary === false || event.button !== 0) return;
    const control = event.target?.closest?.('button, input, select, textarea, a, [contenteditable]');
    if (control && control !== handle) return;
    const bounds = sheet.getBoundingClientRect();
    const currentOffset = Number.isFinite(bounds.bottom) && Number.isFinite(globalThis.innerHeight)
      ? Math.max(0,bounds.bottom-globalThis.innerHeight) : 0;
    // If grabbed during the entrance, start from the actual visible position.
    stopEntrance();
    pointer = event.pointerId;startY = event.clientY-currentOffset;offset = currentOffset;height = bounds.height;
    draw(currentOffset);
    sheet.classList.add('is-sheet-dragging');
    try {dragArea.setPointerCapture(pointer);} catch {}
    event.preventDefault();
  });
  dragArea.addEventListener('pointermove', (event) => {
    if (event.pointerId !== pointer) return;
    draw(event.clientY - startY);
    if (offset > 5) suppressUntil = Date.now() + 500;
    event.preventDefault();
  });
  function release(event) {
    if (event.pointerId !== pointer) return;
    const captured = pointer;pointer = null;
    try {dragArea.releasePointerCapture(captured);} catch {}
    if (event.type !== 'pointerup') {settle(false);return;}
    // Decide only after release. Tiny flicks never dismiss the sheet.
    settle(offset >= Math.min(180, Math.max(96, height * 0.28)));
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) dragArea.addEventListener(name, release);
  dragArea.addEventListener('click', (event) => {
    if (event.detail !== 0 && Date.now() < suppressUntil) {event.preventDefault();event.stopImmediatePropagation();}
  }, true);
  return {reset,enter};
}
