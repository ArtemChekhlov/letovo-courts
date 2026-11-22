// Pure geometry for the pannable/zoomable campus map.
// Keeping this independent from the DOM makes pinch anchoring and limits testable.

export const MAP_MAX_WIDTH = 1600;

export function clampMapWidth(width, viewportWidth, maxWidth = MAP_MAX_WIDTH) {
  const minimum = Math.max(0, Number(viewportWidth) || 0);
  const requested = Number(width);
  const maximum = Math.max(minimum, Number(maxWidth) || MAP_MAX_WIDTH);
  if (!Number.isFinite(requested)) return minimum;
  return Math.min(maximum, Math.max(minimum, requested));
}

/**
 * Return the new scroll offsets that keep a viewport point over the same map
 * point while the map width changes.
 */
export function zoomAround({
  oldWidth,
  oldHeight,
  newWidth,
  scrollLeft = 0,
  scrollTop = 0,
  anchorX = 0,
  anchorY = 0,
}) {
  if (!(oldWidth > 0) || !(oldHeight > 0) || !(newWidth > 0)) {
    return { width: newWidth, height: oldHeight, left: scrollLeft, top: scrollTop };
  }
  const mapX = (scrollLeft + anchorX) / oldWidth;
  const mapY = (scrollTop + anchorY) / oldHeight;
  const height = oldHeight * (newWidth / oldWidth);
  return {
    width: newWidth,
    height,
    left: mapX * newWidth - anchorX,
    top: mapY * height - anchorY,
  };
}

/**
 * Calculate one absolute frame of a pinch. The map point below the initial
 * midpoint travels with the moving midpoint, so this supports panning and
 * zooming at the same time. Width is clamped to the viewport and max width.
 */
export function pinchFrame({
  startWidth,
  startHeight,
  startScrollLeft = 0,
  startScrollTop = 0,
  startMidX,
  startMidY,
  currentMidX,
  currentMidY,
  startDistance,
  currentDistance,
  viewportWidth,
  maxWidth = MAP_MAX_WIDTH,
}) {
  const safeDistance = Number(startDistance);
  const distance = Number(currentDistance);
  const scale = safeDistance > 0 && Number.isFinite(distance) && distance > 0
    ? distance / safeDistance
    : 1;
  const width = clampMapWidth(Number(startWidth) * scale, viewportWidth, maxWidth);
  if (!(startWidth > 0) || !(startHeight > 0) || !(width > 0)) {
    return { width, height: startHeight, left: startScrollLeft, top: startScrollTop };
  }
  // The map point under the initial midpoint follows the moving midpoint.
  const mapX = (startScrollLeft + startMidX) / startWidth;
  const mapY = (startScrollTop + startMidY) / startHeight;
  const height = startHeight * (width / startWidth);
  return {
    width,
    height,
    left: mapX * width - currentMidX,
    top: mapY * height - currentMidY,
  };
}

export function midpoint(first, second) {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
}

export function distance(first, second) {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

export function mountMapGestures(viewport, { map, setWidth, minWidthScale = 1, getMinWidth = () => viewport.clientWidth * minWidthScale, maxWidth = MAP_MAX_WIDTH }) {
  const pointers = new Map();
  let gesture = null, moved = false, suppressUntil = 0;
  const local = (point) => {
    const rect = viewport.getBoundingClientRect();
    return { x: point.x - rect.left, y: point.y - rect.top };
  };
  const capture = (id) => { try { viewport.setPointerCapture(id); } catch { /* Pointer already ended. */ } };
  function begin() {
    const points = [...pointers.values()];
    if (points.length === 2) {
      const center = local(midpoint(...points));
      gesture = { kind: 'pinch', startWidth: map.offsetWidth, startHeight: map.offsetHeight,
        startScrollLeft: viewport.scrollLeft, startScrollTop: viewport.scrollTop,
        startMidX: center.x, startMidY: center.y, startDistance: distance(...points) };
      moved = true;
      for (const id of pointers.keys()) capture(id);
      viewport.classList.add('is-dragging');
    } else if (points.length === 1) {
      gesture = { kind: 'pan', x: points[0].x, y: points[0].y, left: viewport.scrollLeft, top: viewport.scrollTop };
    } else {
      gesture = null;
      moved = false;
      viewport.classList.remove('is-dragging');
    }
  }
  viewport.addEventListener('pointerdown', (event) => {
    if (pointers.size >= 2 || (event.pointerType === 'mouse' && (event.button !== 0 || event.target.closest('button')))) return;
    if (!pointers.size) { suppressUntil = 0; moved = false; }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (event.pointerType === 'mouse') capture(event.pointerId);
    begin();
  });
  viewport.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId) || !gesture) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (gesture.kind === 'pinch') {
      const points = [...pointers.values()], center = local(midpoint(...points));
      const frame = pinchFrame({ ...gesture, currentMidX: center.x, currentMidY: center.y,
        currentDistance: distance(...points), viewportWidth: getMinWidth(), maxWidth });
      setWidth(frame.width);
      viewport.scrollTo({ left: frame.left, top: frame.top, behavior: 'instant' });
    } else {
      const dx = gesture.x - event.clientX, dy = gesture.y - event.clientY;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      moved = true;
      capture(event.pointerId);
      viewport.classList.add('is-dragging');
      viewport.scrollTo({ left: gesture.left + dx, top: gesture.top + dy, behavior: 'instant' });
    }
    event.preventDefault();
  });
  function finish(event) {
    if (event.type === 'lostpointercapture' && event.target !== viewport) return;
    if (!pointers.has(event.pointerId)) return;
    if (moved) suppressUntil = Date.now() + 450;
    pointers.delete(event.pointerId);
    begin();
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) viewport.addEventListener(type, finish);
  viewport.addEventListener('click', (event) => {
    // Keyboard activation has detail=0 and remains available after a gesture.
    if (event.detail !== 0 && Date.now() < suppressUntil) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  }, true);
  viewport.addEventListener('wheel', (event) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const anchor = local({ x: event.clientX, y: event.clientY });
    const frame = zoomAround({ oldWidth: map.offsetWidth, oldHeight: map.offsetHeight,
      newWidth: clampMapWidth(map.offsetWidth * Math.exp(-event.deltaY * 0.01), getMinWidth(), maxWidth),
      scrollLeft: viewport.scrollLeft, scrollTop: viewport.scrollTop, anchorX: anchor.x, anchorY: anchor.y });
    setWidth(frame.width);
    viewport.scrollTo({ left: frame.left, top: frame.top, behavior: 'instant' });
  }, { passive: false });
}
