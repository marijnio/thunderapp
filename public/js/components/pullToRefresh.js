export const PTR_INDICATOR_HEIGHT = 52;
export const PTR_THRESHOLD_PX = 56;
export const PTR_MAX_PULL_PX = 104;
export const PTR_START_SLOP_PX = 5;

const DEFAULT_TIMINGS = {
  minSpinnerMs: 350,
  doneHoldMs: 550,
  offlineHoldMs: 950,
  collapseMs: 240,
  reloadFallbackMs: 5000,
};

export function computePullDistance(rawDy) {
  if (!Number.isFinite(rawDy) || rawDy <= 0) return 0;
  return Math.min(PTR_MAX_PULL_PX, (rawDy * 0.65) / (1 + rawDy / 320));
}

export function computeIndicatorOffset(pullPx) {
  if (!Number.isFinite(pullPx) || pullPx <= 0) {
    return -PTR_INDICATOR_HEIGHT;
  }
  return pullPx <= PTR_INDICATOR_HEIGHT
    ? pullPx - PTR_INDICATOR_HEIGHT
    : (pullPx - PTR_INDICATOR_HEIGHT) * 0.5;
}

export function shouldIgnorePullTarget(
  target,
  scrollEl,
  doc = typeof document !== 'undefined' ? document : null
) {
  if (!target || typeof target.closest !== 'function') return true;
  if (doc?.querySelector?.('.modal-backdrop, .meme-overlay')) return true;

  if (
    target.closest(
      '.floorplan-viewport, input, textarea, select, [contenteditable="true"], [data-no-ptr]'
    )
  ) {
    return true;
  }

  let node = target;
  while (node && node !== scrollEl) {
    if ((node.scrollTop || 0) > 0) return true;
    node = node.parentElement ?? node.parentNode ?? null;
  }

  return false;
}

export function renderPullToRefreshIndicator() {
  return `
    <div id="ptr-indicator" class="ptr-indicator" aria-hidden="true" role="status" aria-live="polite">
      <div class="ptr-pill">
        <span class="ptr-icon" aria-hidden="true">
          <svg class="ptr-arrow-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <polyline points="19 12 12 19 5 12"></polyline>
          </svg>
          <svg class="ptr-spinner-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
            <path d="M21 12a9 9 0 1 1-2.64-6.36"></path>
          </svg>
          <svg class="ptr-check-svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        </span>
        <span class="ptr-label">PULL TO REFRESH</span>
      </div>
    </div>
  `;
}

export function setupPullToRefresh({
  scrollEl,
  contentEl,
  indicatorEl,
  triggerEls = [],
  onRefresh,
  timings = {},
} = {}) {
  if (!scrollEl || !contentEl || !indicatorEl) {
    return {
      isActive: () => false,
      isRefreshing: () => false,
      cleanup() {},
    };
  }

  const opts = { ...DEFAULT_TIMINGS, ...timings };
  const targets = Array.from(new Set([scrollEl, ...triggerEls].filter(Boolean)));
  const labelEl = indicatorEl.querySelector('.ptr-label');

  let destroyed = false;
  let tracking = false;
  let pulling = false;
  let armed = false;
  let isRefreshing = false;
  let startX = 0;
  let startY = 0;
  let pullOriginY = 0;
  let pullPx = 0;
  let suppressClickUntil = 0;

  let collapseTimer = null;
  let stateHoldTimer = null;
  let reloadFallbackTimer = null;

  function clearTimers() {
    if (collapseTimer) {
      clearTimeout(collapseTimer);
      collapseTimer = null;
    }
    if (stateHoldTimer) {
      clearTimeout(stateHoldTimer);
      stateHoldTimer = null;
    }
    if (reloadFallbackTimer) {
      clearTimeout(reloadFallbackTimer);
      reloadFallbackTimer = null;
    }
  }

  function setIndicatorState(state, text) {
    indicatorEl.classList.toggle('ptr-indicator--ready', state === 'ready');
    indicatorEl.classList.toggle(
      'ptr-indicator--refreshing',
      state === 'refreshing'
    );
    indicatorEl.classList.toggle('ptr-indicator--done', state === 'done');
    indicatorEl.classList.toggle('ptr-indicator--offline', state === 'offline');
    if (labelEl) {
      labelEl.textContent = text;
    }
  }

  function collapseToIdle() {
    clearTimers();
    contentEl.classList.add('ptr-animating');
    indicatorEl.classList.add('ptr-animating');
    contentEl.style.transform = 'translate3d(0, 0, 0)';
    indicatorEl.style.transform = `translate3d(0, -${PTR_INDICATOR_HEIGHT}px, 0)`;
    indicatorEl.style.opacity = '0';

    collapseTimer = setTimeout(() => {
      collapseTimer = null;
      if (destroyed) return;
      contentEl.classList.remove('ptr-animating');
      indicatorEl.classList.remove('ptr-animating');
      contentEl.style.transform = '';
      indicatorEl.style.visibility = 'hidden';
      indicatorEl.setAttribute('aria-hidden', 'true');
      setIndicatorState('idle', 'PULL TO REFRESH');
      isRefreshing = false;
      pullPx = 0;
      armed = false;
    }, opts.collapseMs);
  }

  function onTouchStart(e) {
    if (
      destroyed ||
      isRefreshing ||
      !e.touches ||
      e.touches.length !== 1 ||
      (scrollEl.scrollTop || 0) > 1 ||
      shouldIgnorePullTarget(e.target, scrollEl)
    ) {
      return;
    }

    if (collapseTimer) {
      clearTimeout(collapseTimer);
      collapseTimer = null;
      contentEl.classList.remove('ptr-animating');
      indicatorEl.classList.remove('ptr-animating');
      contentEl.style.transform = '';
      indicatorEl.style.transform = `translate3d(0, -${PTR_INDICATOR_HEIGHT}px, 0)`;
      indicatorEl.style.opacity = '0';
      indicatorEl.style.visibility = 'hidden';
      indicatorEl.setAttribute('aria-hidden', 'true');
      setIndicatorState('idle', 'PULL TO REFRESH');
    }

    const touch = e.touches[0];
    startX = touch.clientX;
    startY = touch.clientY;
    pullOriginY = touch.clientY;
    tracking = true;
    pulling = false;
    armed = false;
    pullPx = 0;
  }

  function onTouchMove(e) {
    if (destroyed || !tracking || isRefreshing) return;

    if (!e.touches || e.touches.length !== 1) {
      tracking = false;
      if (pulling) {
        pulling = false;
        collapseToIdle();
      }
      return;
    }

    const touch = e.touches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;

    if (!pulling) {
      if (
        (scrollEl.scrollTop || 0) > 1 ||
        dy < -PTR_START_SLOP_PX ||
        (Math.abs(dx) > PTR_START_SLOP_PX && Math.abs(dx) >= dy)
      ) {
        tracking = false;
        return;
      }

      if (dy > PTR_START_SLOP_PX && dy > Math.abs(dx) * 1.2) {
        if (e.cancelable === false) {
          tracking = false;
          return;
        }
        pulling = true;
        pullOriginY = touch.clientY;
        contentEl.classList.remove('ptr-animating');
        indicatorEl.classList.remove('ptr-animating');
        indicatorEl.setAttribute('aria-hidden', 'false');
        setIndicatorState('pulling', 'PULL TO REFRESH');
      } else {
        return;
      }
    }

    if (e.cancelable) {
      e.preventDefault();
    }

    pullPx = computePullDistance(touch.clientY - pullOriginY);
    contentEl.style.transform =
      pullPx > 0 ? `translate3d(0, ${pullPx.toFixed(1)}px, 0)` : '';
    indicatorEl.style.transform = `translate3d(0, ${computeIndicatorOffset(pullPx).toFixed(1)}px, 0)`;
    indicatorEl.style.opacity = String(Math.min(1, pullPx / 32));
    indicatorEl.style.visibility = pullPx > 1 ? 'visible' : 'hidden';

    const nextArmed = pullPx >= PTR_THRESHOLD_PX;
    if (nextArmed !== armed) {
      armed = nextArmed;
      setIndicatorState(
        armed ? 'ready' : 'pulling',
        armed ? 'RELEASE TO REFRESH' : 'PULL TO REFRESH'
      );
      if (
        armed &&
        typeof navigator !== 'undefined' &&
        typeof navigator.vibrate === 'function'
      ) {
        navigator.vibrate(10);
      }
    }
  }

  async function runRefreshSequence() {
    isRefreshing = true;
    armed = false;
    contentEl.classList.add('ptr-animating');
    indicatorEl.classList.add('ptr-animating');
    contentEl.style.transform = `translate3d(0, ${PTR_INDICATOR_HEIGHT}px, 0)`;
    indicatorEl.style.transform = 'translate3d(0, 0, 0)';
    indicatorEl.style.opacity = '1';
    indicatorEl.style.visibility = 'visible';
    indicatorEl.setAttribute('aria-hidden', 'false');
    setIndicatorState('refreshing', 'REFRESHING...');

    const startedAt = Date.now();
    let result = { ok: false };
    try {
      result = (await onRefresh?.()) || { ok: true };
    } catch {
      result = { ok: false };
    }

    if (destroyed) return;

    if (result?.reloading) {
      setIndicatorState('refreshing', 'UPDATING APP...');
      reloadFallbackTimer = setTimeout(() => {
        reloadFallbackTimer = null;
        if (!destroyed) collapseToIdle();
      }, opts.reloadFallbackMs);
      return;
    }

    const elapsed = Date.now() - startedAt;
    if (elapsed < opts.minSpinnerMs) {
      await new Promise((resolve) =>
        setTimeout(resolve, opts.minSpinnerMs - elapsed)
      );
    }

    if (destroyed) return;

    if (result?.ok) {
      setIndicatorState('done', 'UPDATED');
      stateHoldTimer = setTimeout(() => {
        stateHoldTimer = null;
        if (!destroyed) collapseToIdle();
      }, opts.doneHoldMs);
    } else {
      setIndicatorState('offline', 'OFFLINE — CACHED DATA');
      stateHoldTimer = setTimeout(() => {
        stateHoldTimer = null;
        if (!destroyed) collapseToIdle();
      }, opts.offlineHoldMs);
    }
  }

  function onTouchEnd(e) {
    if (destroyed || !tracking) return;
    const wasPulling = pulling;
    const wasArmed = armed;
    tracking = false;
    pulling = false;

    if (!wasPulling) {
      armed = false;
      return;
    }

    suppressClickUntil = Date.now() + 300;

    if (wasArmed && e.type !== 'touchcancel') {
      runRefreshSequence();
    } else {
      collapseToIdle();
    }
  }

  function onClickCapture(e) {
    if (Date.now() < suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  for (const el of targets) {
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    el.addEventListener('click', onClickCapture, true);
  }

  return {
    isActive: () => pulling,
    isRefreshing: () => isRefreshing,
    cleanup() {
      if (destroyed) return;
      destroyed = true;
      clearTimers();
      for (const el of targets) {
        el.removeEventListener('touchstart', onTouchStart);
        el.removeEventListener('touchmove', onTouchMove);
        el.removeEventListener('touchend', onTouchEnd);
        el.removeEventListener('touchcancel', onTouchEnd);
        el.removeEventListener('click', onClickCapture, true);
      }
      contentEl.classList.remove('ptr-animating');
      indicatorEl.classList.remove('ptr-animating');
      contentEl.style.transform = '';
      indicatorEl.style.transform = `translate3d(0, -${PTR_INDICATOR_HEIGHT}px, 0)`;
      indicatorEl.style.opacity = '0';
      indicatorEl.style.visibility = 'hidden';
      indicatorEl.setAttribute('aria-hidden', 'true');
      setIndicatorState('idle', 'PULL TO REFRESH');
    },
  };
}
