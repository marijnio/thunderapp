import { apiFetch } from '../api.js';
import { store } from '../state.js';
import { escapeHtml, formatRelativeTime, formatShortTime } from '../utils.js';
import { renderAvatar } from './avatar.js';

const MIN_SCALE = 1;
const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;
const FALLBACK_IMG_W = 1770;
const FALLBACK_IMG_H = 1887;

const HOLD_DELAY_MS = 450;
const HOLD_RING_DELAY_MS = 110;
const HOLD_MOVE_TOLERANCE_PX = 10;
const STALE_MARKER_AGE_MS = 10 * 60 * 1000;

function getServerAlignedNowMs() {
  return Date.now() + (store.state.serverTimeOffsetMs || 0);
}

function isMarkerStale(marker, nowMs) {
  if (!marker?.updatedAt) return false;
  const ts = new Date(marker.updatedAt).getTime();
  if (Number.isNaN(ts)) return false;
  return nowMs - ts >= STALE_MARKER_AGE_MS;
}

let activeResizeHandler = null;
let activeAnimTimer = null;
let activeHoldRingTimer = null;
let activeHoldCommitTimer = null;
let activeRelativeTimer = null;
let activeFloorplanUpdater = null;

function clearHoldTimers() {
  if (activeHoldRingTimer) {
    clearTimeout(activeHoldRingTimer);
    activeHoldRingTimer = null;
  }
  if (activeHoldCommitTimer) {
    clearTimeout(activeHoldCommitTimer);
    activeHoldCommitTimer = null;
  }
}

export function stopFloorplan() {
  clearHoldTimers();
  if (activeResizeHandler) {
    window.removeEventListener('resize', activeResizeHandler);
    activeResizeHandler = null;
  }
  if (activeAnimTimer) {
    clearTimeout(activeAnimTimer);
    activeAnimTimer = null;
  }
  if (activeRelativeTimer) {
    clearInterval(activeRelativeTimer);
    activeRelativeTimer = null;
  }
  activeFloorplanUpdater = null;
}

export function updateFloorplanMarkers() {
  if (typeof activeFloorplanUpdater === 'function') {
    activeFloorplanUpdater();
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

export function renderFloorplan(container, { onOpenAvatar } = {}) {
  stopFloorplan();

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <h1 class="page-title">FLOORPLAN</h1>
        <p class="page-subtitle">Hold anywhere to pin your spot · Pinch or double-tap to zoom</p>
      </div>
      <span id="floorplan-zoom-badge" class="badge badge-yellow-outline font-mono">100%</span>
    </div>

    <div id="floorplan-status-error" class="form-error" hidden></div>

    <div id="floorplan-viewport" class="floorplan-viewport" aria-label="Interactive venue floorplan map">
      <div id="floorplan-stage" class="floorplan-stage">
        <div id="floorplan-canvas" class="floorplan-canvas">
          <img
            id="floorplan-img"
            src="/img/floorplan.png"
            alt="Thunderdome Floorplan"
            class="floorplan-img"
            draggable="false"
          />
          <div id="floorplan-markers" class="floorplan-markers"></div>
        </div>
      </div>

      <div id="floorplan-hold-ring" class="floorplan-hold-ring" hidden aria-hidden="true"></div>
      <div id="floorplan-marker-popover" class="floorplan-marker-popover" hidden></div>

      <div class="floorplan-controls" role="group" aria-label="Map zoom controls">
        <button id="floorplan-zoom-out" type="button" class="floorplan-ctrl-btn" aria-label="Zoom out" title="Zoom out">−</button>
        <button id="floorplan-zoom-reset" type="button" class="floorplan-ctrl-btn floorplan-ctrl-btn--wide" aria-label="Reset zoom" title="Reset zoom">RESET</button>
        <button id="floorplan-zoom-in" type="button" class="floorplan-ctrl-btn" aria-label="Zoom in" title="Zoom in">+</button>
      </div>
    </div>

    <div id="floorplan-crew-bar" class="floorplan-crew-bar"></div>
  `;

  const viewport = container.querySelector('#floorplan-viewport');
  const stage = container.querySelector('#floorplan-stage');
  const canvas = container.querySelector('#floorplan-canvas');
  const img = container.querySelector('#floorplan-img');
  const markersLayer = container.querySelector('#floorplan-markers');
  const holdRing = container.querySelector('#floorplan-hold-ring');
  const popover = container.querySelector('#floorplan-marker-popover');
  const crewBar = container.querySelector('#floorplan-crew-bar');
  const errorBox = container.querySelector('#floorplan-status-error');
  const zoomBadge = container.querySelector('#floorplan-zoom-badge');
  const zoomOutBtn = container.querySelector('#floorplan-zoom-out');
  const zoomResetBtn = container.querySelector('#floorplan-zoom-reset');
  const zoomInBtn = container.querySelector('#floorplan-zoom-in');
  const controls = container.querySelector('.floorplan-controls');

  if (!viewport || !stage || !canvas || !img || !markersLayer || !crewBar) return;

  let scale = MIN_SCALE;
  let tx = 0;
  let ty = 0;
  let selectedUserId = null;
  let popUserId = null;
  let popClearTimer = null;

  const pointers = new Map();
  let pinchLastDist = 0;
  let pinchLastMid = null;
  let singleLast = null;
  let singleStart = null;
  let singleMoved = false;
  let hadMultiTouch = false;
  let placedDuringGesture = false;
  let lastTapTime = 0;
  let lastTapPos = null;

  function showMapError(msg) {
    if (!errorBox) return;
    if (!msg) {
      errorBox.hidden = true;
      errorBox.textContent = '';
      return;
    }
    errorBox.textContent = msg;
    errorBox.hidden = false;
  }

  function hideHoldRing() {
    clearHoldTimers();
    if (holdRing) {
      holdRing.hidden = true;
      holdRing.classList.remove('floorplan-hold-ring--active');
    }
  }

  function syncCanvasSize() {
    const vw = viewport.clientWidth || 1;
    const vh = viewport.clientHeight || 1;
    const natW = img.naturalWidth || FALLBACK_IMG_W;
    const natH = img.naturalHeight || FALLBACK_IMG_H;
    const fit = Math.min(vw / natW, vh / natH);
    const width = Math.max(1, Math.round(natW * fit));
    const height = Math.max(1, Math.round(natH * fit));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }

  function clampPosition() {
    if (scale <= MIN_SCALE + 0.001) {
      scale = MIN_SCALE;
      tx = 0;
      ty = 0;
      return;
    }

    const vw = viewport.clientWidth || 1;
    const vh = viewport.clientHeight || 1;
    const baseW = canvas.offsetWidth || img.offsetWidth || vw;
    const baseH = canvas.offsetHeight || img.offsetHeight || vh;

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
    stage.style.setProperty('--map-inv-scale', String(1 / scale));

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

  function focusOnMarker(marker) {
    const baseW = canvas.offsetWidth || img.offsetWidth || 1;
    const baseH = canvas.offsetHeight || img.offsetHeight || 1;
    const targetScale = clamp(Math.max(scale, 2.2), MIN_SCALE, MAX_SCALE);
    const lx = (marker.x - 0.5) * baseW;
    const ly = (marker.y - 0.5) * baseH;

    scale = targetScale;
    tx = -lx * targetScale;
    ty = -ly * targetScale;
    applyTransform(true);
  }

  async function clearMyMarker() {
    const myId = store.state.user?.id;
    if (!myId) return;
    const prevMarkers = store.state.mapMarkers || [];
    showMapError('');

    if (selectedUserId === myId) {
      selectedUserId = null;
    }
    store.setState({
      mapMarkers: prevMarkers.filter((m) => m.userId !== myId),
    });
    store.saveSnapshot();
    renderMarkerOverlays();

    try {
      const res = await apiFetch('/api/map/marker', { method: 'DELETE' });
      if (Array.isArray(res?.markers)) {
        store.setState({ mapMarkers: res.markers });
        store.saveSnapshot();
        renderMarkerOverlays();
      }
    } catch (err) {
      store.setState({ mapMarkers: prevMarkers });
      store.saveSnapshot();
      renderMarkerOverlays();
      showMapError(err.message || 'Could not clear your map pin.');
    }
  }

  async function placeMyMarker(nx, ny) {
    const user = store.state.user;
    if (!user) return;
    showMapError('');

    const prevMarkers = store.state.mapMarkers || [];
    const nowIso = new Date().toISOString();
    const optimistic = {
      userId: user.id,
      username: user.username,
      displayName: user.displayName || user.username,
      avatarUrl: user.avatarUrl || '',
      x: Math.round(nx * 10000) / 10000,
      y: Math.round(ny * 10000) / 10000,
      updatedAt: nowIso,
    };

    const withoutMe = prevMarkers.filter((m) => m.userId !== user.id);
    popUserId = user.id;
    if (popClearTimer) clearTimeout(popClearTimer);
    popClearTimer = setTimeout(() => {
      popUserId = null;
    }, 360);

    selectedUserId = user.id;
    store.setState({ mapMarkers: [optimistic, ...withoutMe] });
    store.saveSnapshot();
    renderMarkerOverlays();

    try {
      const res = await apiFetch('/api/map/marker', {
        method: 'PUT',
        body: { x: optimistic.x, y: optimistic.y },
      });
      if (Array.isArray(res?.markers)) {
        store.setState({ mapMarkers: res.markers });
        store.saveSnapshot();
        renderMarkerOverlays();
      }
    } catch (err) {
      store.setState({ mapMarkers: prevMarkers });
      store.saveSnapshot();
      renderMarkerOverlays();
      showMapError(err.message || 'Could not save your map pin.');
    }
  }

  function renderPopover(markers) {
    if (!popover) return;
    const selected = selectedUserId
      ? markers.find((m) => m.userId === selectedUserId)
      : null;

    if (!selected) {
      selectedUserId = null;
      popover.hidden = true;
      popover.innerHTML = '';
      return;
    }

    const myId = store.state.user?.id;
    const isMe = myId === selected.userId;
    const nowMs = getServerAlignedNowMs();
    const isStale = isMarkerStale(selected, nowMs);
    const tz = store.state.eventConfig?.eventTimezone || 'Europe/Amsterdam';
    const rel = formatRelativeTime(selected.updatedAt, nowMs);
    const exact = formatShortTime(selected.updatedAt, tz);
    const timeText = exact ? `${rel} · ${exact}` : rel;

    popover.hidden = false;
    popover.innerHTML = `
      <div class="floorplan-marker-popover-main">
        ${renderAvatar({
          username: selected.displayName || selected.username,
          avatarUrl: selected.avatarUrl,
          size: 36,
          isMe,
        })}
        <div class="floorplan-marker-popover-info">
          <div class="floorplan-marker-popover-name">
            ${escapeHtml(selected.displayName || selected.username)}
            ${isMe ? `<span class="badge badge-yellow" style="margin-left:6px;">YOU</span>` : ''}
            ${isStale ? `<span class="badge badge-dark" style="margin-left:6px;">OLD PIN</span>` : ''}
          </div>
          <div class="floorplan-marker-popover-time font-mono">Pinned ${escapeHtml(timeText)}</div>
        </div>
      </div>
      <div class="floorplan-marker-popover-actions">
        ${
          isMe
            ? `<button id="floorplan-popover-clear" type="button" class="btn btn-danger btn-sm">CLEAR PIN</button>`
            : ''
        }
        <button id="floorplan-popover-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
      </div>
    `;

    popover.querySelector('#floorplan-popover-close')?.addEventListener('click', () => {
      selectedUserId = null;
      renderMarkerOverlays();
    });

    popover.querySelector('#floorplan-popover-clear')?.addEventListener('click', () => {
      clearMyMarker();
    });
  }

  function renderCrewBar(markers) {
    const user = store.state.user;
    const myId = user?.id;
    const myMarker = markers.find((m) => m.userId === myId);
    const nowMs = getServerAlignedNowMs();

    const listHtml =
      markers.length === 0
        ? `<div class="floorplan-crew-empty">Hold anywhere on the map to drop your pin</div>`
        : `
          <div class="floorplan-crew-list">
            ${markers
              .map((m) => {
                const isMe = m.userId === myId;
                const isSelected = m.userId === selectedUserId;
                const isStale = isMarkerStale(m, nowMs);
                const rel = formatRelativeTime(m.updatedAt, nowMs);
                return `
                  <button
                    type="button"
                    class="floorplan-crew-chip ${isMe ? 'floorplan-crew-chip--me' : ''} ${isSelected ? 'floorplan-crew-chip--active' : ''} ${isStale ? 'floorplan-crew-chip--stale' : ''}"
                    data-crew-marker="${m.userId}"
                  >
                    ${renderAvatar({
                      username: m.displayName || m.username,
                      avatarUrl: m.avatarUrl,
                      size: 24,
                      isMe,
                    })}
                    <span class="floorplan-crew-chip-name">${escapeHtml(m.displayName || m.username)}</span>
                    <span class="floorplan-crew-chip-time font-mono">${escapeHtml(rel)}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        `;

    crewBar.innerHTML = `
      ${listHtml}
      <div class="floorplan-crew-actions">
        ${
          myMarker
            ? `<button id="floorplan-clear-pin-btn" type="button" class="btn btn-danger btn-sm">CLEAR PIN</button>`
            : ''
        }
        <button id="floorplan-avatar-btn" type="button" class="btn btn-dark btn-sm floorplan-avatar-btn">
          ${
            user
              ? renderAvatar({
                  username: user.displayName || user.username,
                  avatarUrl: user.avatarUrl || '',
                  size: 20,
                  isMe: true,
                })
              : ''
          }
          <span>PROFILE</span>
        </button>
      </div>
    `;

    crewBar.querySelectorAll('[data-crew-marker]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = Number(btn.dataset.crewMarker);
        const marker = (store.state.mapMarkers || []).find((m) => m.userId === uid);
        if (!marker) return;
        selectedUserId = uid;
        focusOnMarker(marker);
        renderMarkerOverlays();
      });
    });

    crewBar.querySelector('#floorplan-clear-pin-btn')?.addEventListener('click', () => {
      clearMyMarker();
    });

    crewBar.querySelector('#floorplan-avatar-btn')?.addEventListener('click', () => {
      onOpenAvatar?.();
    });
  }

  function renderMarkerOverlays() {
    const markers = Array.isArray(store.state.mapMarkers)
      ? store.state.mapMarkers
      : [];
    const myId = store.state.user?.id;
    const nowMs = getServerAlignedNowMs();

    // Sort so selected or current user renders on top
    const ordered = [...markers].sort((a, b) => {
      const aScore = (a.userId === selectedUserId ? 2 : 0) + (a.userId === myId ? 1 : 0);
      const bScore = (b.userId === selectedUserId ? 2 : 0) + (b.userId === myId ? 1 : 0);
      return aScore - bScore;
    });

    markersLayer.innerHTML = ordered
      .map((m) => {
        const isMe = m.userId === myId;
        const isSelected = m.userId === selectedUserId;
        const isPop = m.userId === popUserId;
        const isStale = isMarkerStale(m, nowMs);
        return `
          <button
            type="button"
            class="map-marker ${isMe ? 'map-marker--me' : ''} ${isSelected ? 'map-marker--selected' : ''} ${isStale ? 'map-marker--stale' : ''}"
            data-marker-user="${m.userId}"
            style="left:${(m.x * 100).toFixed(4)}%;top:${(m.y * 100).toFixed(4)}%;"
            aria-label="${escapeHtml(m.displayName || m.username)} location marker"
          >
            <span class="map-marker-inner ${isPop ? 'map-marker-inner--pop' : ''}">
              <span class="map-marker-pin">
                ${renderAvatar({
                  username: m.displayName || m.username,
                  avatarUrl: m.avatarUrl,
                  size: 32,
                  isMe,
                })}
              </span>
              <span class="map-marker-label">${escapeHtml(m.displayName || m.username)}</span>
            </span>
          </button>
        `;
      })
      .join('');

    markersLayer.querySelectorAll('[data-marker-user]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const uid = Number(btn.dataset.markerUser);
        selectedUserId = selectedUserId === uid ? null : uid;
        renderMarkerOverlays();
      });
    });

    renderPopover(markers);
    renderCrewBar(markers);
  }

  activeFloorplanUpdater = renderMarkerOverlays;

  function getTwoPointers() {
    const iter = pointers.values();
    return [iter.next().value, iter.next().value];
  }

  controls?.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
  });

  popover?.addEventListener('pointerdown', (e) => {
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

  viewport.addEventListener('contextmenu', (e) => e.preventDefault());

  viewport.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    if (
      e.target.closest('.floorplan-controls') ||
      e.target.closest('.floorplan-marker-popover') ||
      e.target.closest('.map-marker')
    ) {
      return;
    }

    viewport.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.size === 1) {
      hadMultiTouch = false;
      placedDuringGesture = false;
      singleStart = { x: e.clientX, y: e.clientY };
      singleLast = { x: e.clientX, y: e.clientY };
      singleMoved = false;
      if (scale > MIN_SCALE + 0.01) {
        viewport.classList.add('floorplan-viewport--dragging');
      }

      const canvasRect = canvas.getBoundingClientRect();
      const padX = canvasRect.width * 0.02;
      const padY = canvasRect.height * 0.02;
      const insideCanvas =
        canvasRect.width > 0 &&
        canvasRect.height > 0 &&
        e.clientX >= canvasRect.left - padX &&
        e.clientX <= canvasRect.right + padX &&
        e.clientY >= canvasRect.top - padY &&
        e.clientY <= canvasRect.bottom + padY;

      if (insideCanvas) {
        const clientX = e.clientX;
        const clientY = e.clientY;
        const nx = clamp((clientX - canvasRect.left) / canvasRect.width, 0, 1);
        const ny = clamp((clientY - canvasRect.top) / canvasRect.height, 0, 1);

        clearHoldTimers();
        activeHoldRingTimer = setTimeout(() => {
          activeHoldRingTimer = null;
          if (!holdRing || pointers.size !== 1 || singleMoved || hadMultiTouch) return;
          const vpRect = viewport.getBoundingClientRect();
          holdRing.style.left = `${clientX - vpRect.left}px`;
          holdRing.style.top = `${clientY - vpRect.top}px`;
          holdRing.hidden = false;
          holdRing.classList.remove('floorplan-hold-ring--active');
          void holdRing.offsetWidth;
          holdRing.classList.add('floorplan-hold-ring--active');
        }, HOLD_RING_DELAY_MS);

        activeHoldCommitTimer = setTimeout(() => {
          activeHoldCommitTimer = null;
          if (pointers.size !== 1 || singleMoved || hadMultiTouch) {
            hideHoldRing();
            return;
          }
          placedDuringGesture = true;
          hideHoldRing();
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(30);
          }
          placeMyMarker(nx, ny);
        }, HOLD_DELAY_MS);
      }
    } else if (pointers.size === 2) {
      hadMultiTouch = true;
      hideHoldRing();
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
      if (placedDuringGesture) {
        singleLast = { x: e.clientX, y: e.clientY };
        return;
      }

      const dx = e.clientX - singleLast.x;
      const dy = e.clientY - singleLast.y;
      if (
        singleStart &&
        Math.hypot(e.clientX - singleStart.x, e.clientY - singleStart.y) >
          HOLD_MOVE_TOLERANCE_PX
      ) {
        singleMoved = true;
        hideHoldRing();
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
    hideHoldRing();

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

      if (!isCancel && !hadMultiTouch && !singleMoved && !placedDuringGesture) {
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
          if (selectedUserId !== null) {
            selectedUserId = null;
            renderMarkerOverlays();
          }
        }
      }

      placedDuringGesture = false;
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
    syncCanvasSize();
    applyTransform(false);
  });

  activeResizeHandler = () => {
    syncCanvasSize();
    applyTransform(false);
  };
  window.addEventListener('resize', activeResizeHandler);

  activeRelativeTimer = setInterval(() => {
    renderMarkerOverlays();
  }, 30000);

  syncCanvasSize();
  applyTransform(false);
  renderMarkerOverlays();
}
