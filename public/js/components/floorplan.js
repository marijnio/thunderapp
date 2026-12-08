const MIN_SCALE = 1;
const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;

let activeResizeHandler = null;
let activeAnimTimer = null;

export function stopFloorplan() {
  if (activeResizeHandler) {
    window.removeEventListener('resize', activeResizeHandler);
    activeResizeHandler = null;
  }
  if (activeAnimTimer) {
    clearTimeout(activeAnimTimer);
    activeAnimTimer = null;
  }
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function distanceBetween(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

function midpointBetween(a, b) {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  };
}

export function renderFloorplan(container) {
  stopFloorplan();

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <h1 class="page-title">FLOORPLAN</h1>
        <p class="page-subtitle">Pinch, drag, or double-tap to zoom</p>
      </div>
      <span id="floorplan-zoom-badge" class="badge badge-yellow-outline font-mono">100%</span>
    </div>

    <div id="floorplan-viewport" class="floorplan-viewport" aria-label="Interactive venue floorplan map">
      <div id="floorplan-stage" class="floorplan-stage">
        <img
          id="floorplan-img"
          src="/img/floorplan.png"
          alt="Thunderdome Floorplan"
          class="floorplan-img"
          draggable="false"
        />
      </div>

      <div class="floorplan-controls" role="group" aria-label="Map zoom controls">
        <button id="floorplan-zoom-out" type="button" class="floorplan-ctrl-btn" aria-label="Zoom out" title="Zoom out">−</button>
        <button id="floorplan-zoom-reset" type="button" class="floorplan-ctrl-btn floorplan-ctrl-btn--wide" aria-label="Reset zoom" title="Reset zoom">RESET</button>
        <button id="floorplan-zoom-in" type="button" class="floorplan-ctrl-btn" aria-label="Zoom in" title="Zoom in">+</button>
      </div>
    </div>
  `;

  const viewport = container.querySelector('#floorplan-viewport');
  const stage = container.querySelector('#floorplan-stage');
  const img = container.querySelector('#floorplan-img');
  const zoomBadge = container.querySelector('#floorplan-zoom-badge');
  const zoomOutBtn = container.querySelector('#floorplan-zoom-out');
  const zoomResetBtn = container.querySelector('#floorplan-zoom-reset');
  const zoomInBtn = container.querySelector('#floorplan-zoom-in');
  const controls = container.querySelector('.floorplan-controls');

  if (!viewport || !stage || !img) return;

  let scale = MIN_SCALE;
  let tx = 0;
  let ty = 0;

  const pointers = new Map();
  let pinchLastDist = 0;
  let pinchLastMid = null;
  let singleLast = null;
  let singleStart = null;
  let singleMoved = false;
  let hadMultiTouch = false;
  let lastTapTime = 0;
  let lastTapPos = null;

  function clampPosition() {
    if (scale <= MIN_SCALE + 0.001) {
      scale = MIN_SCALE;
      tx = 0;
      ty = 0;
      return;
    }

    const vw = viewport.clientWidth || 1;
    const vh = viewport.clientHeight || 1;
    const baseW = img.offsetWidth || vw;
    const baseH = img.offsetHeight || vh;

    const maxTx = Math.max(0, (baseW * scale - vw) / 2);
    const maxTy = Math.max(0, (baseH * scale - vh) / 2);

    tx = clamp(tx, -maxTx, maxTx);
    ty = clamp(ty, -maxTy, maxTy);
  }

  function applyTransform(animate = false) {
    clampPosition();

    if (animate) {
      stage.classList.add('floorplan-stage--animate');
      if (activeAnimTimer) clearTimeout(activeAnimTimer);
      activeAnimTimer = setTimeout(() => {
        stage.classList.remove('floorplan-stage--animate');
        activeAnimTimer = null;
      }, 180);
    } else {
      stage.classList.remove('floorplan-stage--animate');
    }

    stage.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;

    const pct = Math.round(scale * 100);
    if (zoomBadge) zoomBadge.textContent = `${pct}%`;

    const atMin = scale <= MIN_SCALE + 0.01;
    const atMax = scale >= MAX_SCALE - 0.01;
    if (zoomOutBtn) zoomOutBtn.disabled = atMin;
    if (zoomResetBtn) zoomResetBtn.disabled = atMin;
    if (zoomInBtn) zoomInBtn.disabled = atMax;

    viewport.classList.toggle('floorplan-viewport--pannable', !atMin);
  }

  function zoomToAround(nextScale, clientX, clientY, animate = false) {
    const clampedScale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
    const rect = viewport.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    const rx = clientX - centerX;
    const ry = clientY - centerY;

    const lx = (rx - tx) / scale;
    const ly = (ry - ty) / scale;

    scale = clampedScale;
    if (scale <= MIN_SCALE + 0.001) {
      scale = MIN_SCALE;
      tx = 0;
      ty = 0;
    } else {
      tx = rx - lx * scale;
      ty = ry - ly * scale;
    }

    applyTransform(animate);
  }

  function getTwoPointers() {
    const iter = pointers.values();
    return [iter.next().value, iter.next().value];
  }

  controls?.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
  });

  zoomInBtn?.addEventListener('click', () => {
    const rect = viewport.getBoundingClientRect();
    zoomToAround(
      scale * 1.4,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      true
    );
  });

  zoomOutBtn?.addEventListener('click', () => {
    const rect = viewport.getBoundingClientRect();
    zoomToAround(
      scale / 1.4,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      true
    );
  });

  zoomResetBtn?.addEventListener('click', () => {
    scale = MIN_SCALE;
    tx = 0;
    ty = 0;
    applyTransform(true);
  });

  viewport.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.target.closest('.floorplan-controls')) return;

    viewport.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      hadMultiTouch = false;
      singleStart = { x: e.clientX, y: e.clientY };
      singleLast = { x: e.clientX, y: e.clientY };
      singleMoved = false;
      if (scale > MIN_SCALE + 0.01) {
        viewport.classList.add('floorplan-viewport--dragging');
      }
    } else if (pointers.size === 2) {
      hadMultiTouch = true;
      singleLast = null;
      viewport.classList.remove('floorplan-viewport--dragging');
      const [p1, p2] = getTwoPointers();
      pinchLastDist = distanceBetween(p1, p2);
      pinchLastMid = midpointBetween(p1, p2);
    }
  });

  viewport.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 2) {
      const [p1, p2] = getTwoPointers();
      const dist = distanceBetween(p1, p2);
      const mid = midpointBetween(p1, p2);

      if (pinchLastDist > 0 && pinchLastMid) {
        const rect = viewport.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;

        const prevRx = pinchLastMid.x - centerX;
        const prevRy = pinchLastMid.y - centerY;
        const rx = mid.x - centerX;
        const ry = mid.y - centerY;

        const lx = (prevRx - tx) / scale;
        const ly = (prevRy - ty) / scale;

        scale = clamp(scale * (dist / pinchLastDist), MIN_SCALE, MAX_SCALE);
        tx = rx - lx * scale;
        ty = ry - ly * scale;
        applyTransform(false);
      }

      pinchLastDist = dist;
      pinchLastMid = mid;
      return;
    }

    if (pointers.size === 1 && singleLast) {
      const dx = e.clientX - singleLast.x;
      const dy = e.clientY - singleLast.y;
      if (singleStart && Math.hypot(e.clientX - singleStart.x, e.clientY - singleStart.y) > 8) {
        singleMoved = true;
      }

      if (scale > MIN_SCALE + 0.01) {
        tx += dx;
        ty += dy;
        applyTransform(false);
      }

      singleLast = { x: e.clientX, y: e.clientY };
    }
  });

  const handlePointerEnd = (e, isCancel) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);

    if (pointers.size === 1) {
      // Transitioning from 2 fingers to 1 finger: re-anchor remaining pointer to avoid jumps
      const remaining = pointers.values().next().value;
      singleLast = { x: remaining.x, y: remaining.y };
      singleStart = { x: remaining.x, y: remaining.y };
      pinchLastDist = 0;
      pinchLastMid = null;
      if (scale > MIN_SCALE + 0.01) {
        viewport.classList.add('floorplan-viewport--dragging');
      }
      return;
    }

    if (pointers.size === 0) {
      viewport.classList.remove('floorplan-viewport--dragging');
      pinchLastDist = 0;
      pinchLastMid = null;

      if (!isCancel && !hadMultiTouch && !singleMoved) {
        const now = Date.now();
        const pos = { x: e.clientX, y: e.clientY };
        if (
          lastTapPos &&
          now - lastTapTime < 300 &&
          distanceBetween(pos, lastTapPos) < 24
        ) {
          lastTapTime = 0;
          lastTapPos = null;
          if (scale > MIN_SCALE + 0.05) {
            scale = MIN_SCALE;
            tx = 0;
            ty = 0;
            applyTransform(true);
          } else {
            zoomToAround(DOUBLE_TAP_SCALE, pos.x, pos.y, true);
          }
        } else {
          lastTapTime = now;
          lastTapPos = pos;
        }
      }

      singleLast = null;
      singleStart = null;
      singleMoved = false;
    }
  };

  viewport.addEventListener('pointerup', (e) => handlePointerEnd(e, false));
  viewport.addEventListener('pointercancel', (e) => handlePointerEnd(e, true));

  // Prevent iOS Safari native gesture zoom inside the map viewport
  const preventNativeGesture = (e) => e.preventDefault();
  viewport.addEventListener('gesturestart', preventNativeGesture);
  viewport.addEventListener('gesturechange', preventNativeGesture);

  // Mouse wheel zoom support for desktop
  viewport.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
      zoomToAround(scale * factor, e.clientX, e.clientY, false);
    },
    { passive: false }
  );

  img.addEventListener('load', () => {
    applyTransform(false);
  });

  activeResizeHandler = () => {
    applyTransform(false);
  };
  window.addEventListener('resize', activeResizeHandler);

  applyTransform(false);
}
