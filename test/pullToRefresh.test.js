import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeIndicatorOffset,
  computePullDistance,
  PTR_INDICATOR_HEIGHT,
  PTR_MAX_PULL_PX,
  PTR_THRESHOLD_PX,
  renderPullToRefreshIndicator,
  setupPullToRefresh,
  shouldIgnorePullTarget,
} from '../public/js/components/pullToRefresh.js';

function createMockClassList() {
  const classes = new Set();
  return {
    add(...names) {
      for (const n of names) classes.add(n);
    },
    remove(...names) {
      for (const n of names) classes.delete(n);
    },
    toggle(name, force) {
      if (force === undefined) {
        if (classes.has(name)) {
          classes.delete(name);
          return false;
        }
        classes.add(name);
        return true;
      }
      if (force) classes.add(name);
      else classes.delete(name);
      return Boolean(force);
    },
    contains(name) {
      return classes.has(name);
    },
    toArray() {
      return Array.from(classes);
    },
  };
}

function createMockElement({
  tagName = 'div',
  scrollTop = 0,
  parentElement = null,
  matchesSelectors = [],
} = {}) {
  const listeners = new Map();
  const attributes = new Map();
  const classList = createMockClassList();

  const el = {
    tagName,
    scrollTop,
    parentElement,
    style: {},
    textContent: '',
    classList,
    childrenBySelector: new Map(),
    addEventListener(type, fn, options) {
      const capture =
        typeof options === 'boolean' ? options : Boolean(options?.capture);
      const key = `${type}:${capture ? 'cap' : 'bub'}`;
      if (!listeners.has(key)) listeners.set(key, []);
      listeners.get(key).push(fn);
    },
    removeEventListener(type, fn, options) {
      const capture =
        typeof options === 'boolean' ? options : Boolean(options?.capture);
      const key = `${type}:${capture ? 'cap' : 'bub'}`;
      const list = listeners.get(key);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(event, capture = false) {
      const key = `${event.type}:${capture ? 'cap' : 'bub'}`;
      const list = [...(listeners.get(key) || [])];
      for (const fn of list) fn(event);
    },
    listenerCount(type, capture = false) {
      const key = `${type}:${capture ? 'cap' : 'bub'}`;
      return (listeners.get(key) || []).length;
    },
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    closest(selector) {
      const tokens = selector.split(',').map((s) => s.trim());
      let cur = this;
      while (cur) {
        for (const t of tokens) {
          if (cur._matches?.includes(t)) return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(selector) {
      return this.childrenBySelector.get(selector) || null;
    },
    _matches: matchesSelectors,
  };
  return el;
}

function createMockTouchEvent(type, { touches = [], target, cancelable = true } = {}) {
  const event = {
    type,
    touches,
    target,
    cancelable,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
  };
  return event;
}

function createPtrFixture({ onRefresh, timings } = {}) {
  const scrollEl = createMockElement({ scrollTop: 0 });
  const headerEl = createMockElement();
  const contentEl = createMockElement({ parentElement: scrollEl });
  const labelEl = createMockElement();
  const indicatorEl = createMockElement({ parentElement: scrollEl });
  indicatorEl.childrenBySelector.set('.ptr-label', labelEl);
  const childEl = createMockElement({ parentElement: contentEl });

  const originalDoc = globalThis.document;
  globalThis.document = {
    querySelector: () => null,
  };

  const controller = setupPullToRefresh({
    scrollEl,
    contentEl,
    indicatorEl,
    triggerEls: [headerEl],
    onRefresh,
    timings: {
      minSpinnerMs: 10,
      doneHoldMs: 15,
      offlineHoldMs: 15,
      collapseMs: 15,
      reloadFallbackMs: 40,
      ...timings,
    },
  });

  return {
    scrollEl,
    headerEl,
    contentEl,
    indicatorEl,
    labelEl,
    childEl,
    controller,
    restoreDoc() {
      if (originalDoc === undefined) delete globalThis.document;
      else globalThis.document = originalDoc;
    },
  };
}

test('computePullDistance applies resistance curve and caps at PTR_MAX_PULL_PX', () => {
  assert.equal(computePullDistance(0), 0);
  assert.equal(computePullDistance(-30), 0);
  assert.equal(computePullDistance(Number.NaN), 0);

  const small = computePullDistance(40);
  assert.ok(small > 0 && small < 40);

  const medium = computePullDistance(160);
  assert.ok(medium > small && medium < 160);
  assert.ok(medium >= PTR_THRESHOLD_PX);

  assert.equal(computePullDistance(5000), PTR_MAX_PULL_PX);
});

test('computeIndicatorOffset is continuous across PTR_INDICATOR_HEIGHT', () => {
  assert.equal(computeIndicatorOffset(0), -PTR_INDICATOR_HEIGHT);
  assert.equal(computeIndicatorOffset(20), 20 - PTR_INDICATOR_HEIGHT);
  assert.equal(computeIndicatorOffset(PTR_INDICATOR_HEIGHT), 0);
  assert.equal(computeIndicatorOffset(PTR_INDICATOR_HEIGHT + 30), 15);
});

test('shouldIgnorePullTarget respects modals, interactive/map zones, and nested scrollers', () => {
  const scrollEl = createMockElement({ scrollTop: 0 });
  const normalChild = createMockElement({ parentElement: scrollEl });
  const openModalDoc = { querySelector: () => ({}) };
  const clearDoc = { querySelector: () => null };

  assert.equal(shouldIgnorePullTarget(null, scrollEl, clearDoc), true);
  assert.equal(shouldIgnorePullTarget(normalChild, scrollEl, openModalDoc), true);
  assert.equal(shouldIgnorePullTarget(normalChild, scrollEl, clearDoc), false);

  for (const selector of [
    '.floorplan-viewport',
    'input',
    'textarea',
    'select',
    '[contenteditable="true"]',
    '[data-no-ptr]',
  ]) {
    const blocked = createMockElement({
      parentElement: scrollEl,
      matchesSelectors: [selector],
    });
    assert.equal(
      shouldIgnorePullTarget(blocked, scrollEl, clearDoc),
      true,
      `Expected ${selector} to be ignored`
    );
  }

  const nestedScroller = createMockElement({
    scrollTop: 24,
    parentElement: scrollEl,
  });
  const nestedChild = createMockElement({ parentElement: nestedScroller });
  assert.equal(shouldIgnorePullTarget(nestedChild, scrollEl, clearDoc), true);

  nestedScroller.scrollTop = 0;
  assert.equal(shouldIgnorePullTarget(nestedChild, scrollEl, clearDoc), false);
});

test('renderPullToRefreshIndicator renders expected DOM markup', () => {
  const html = renderPullToRefreshIndicator();
  assert.match(html, /id="ptr-indicator"/);
  assert.match(html, /class="ptr-pill"/);
  assert.match(html, /PULL TO REFRESH/);
});

test('setupPullToRefresh ignores small taps and lets normal clicks pass', () => {
  let refreshed = 0;
  const fx = createPtrFixture({
    onRefresh: async () => {
      refreshed += 1;
      return { ok: true };
    },
  });

  try {
    fx.scrollEl.dispatchEvent(
      createMockTouchEvent('touchstart', {
        touches: [{ clientX: 100, clientY: 100 }],
        target: fx.childEl,
      })
    );
    const moveEv = createMockTouchEvent('touchmove', {
      touches: [{ clientX: 101, clientY: 103 }],
      target: fx.childEl,
    });
    fx.scrollEl.dispatchEvent(moveEv);
    assert.equal(moveEv.defaultPrevented, false);
    assert.equal(fx.controller.isActive(), false);

    fx.scrollEl.dispatchEvent(
      createMockTouchEvent('touchend', { target: fx.childEl })
    );

    const clickEv = createMockTouchEvent('click', { target: fx.childEl });
    fx.scrollEl.dispatchEvent(clickEv, true);
    assert.equal(clickEv.defaultPrevented, false);
    assert.equal(refreshed, 0);
  } finally {
    fx.controller.cleanup();
    fx.restoreDoc();
  }
});

test('setupPullToRefresh aborts on upward scroll, horizontal swipe, and multi-touch', () => {
  const fx = createPtrFixture({ onRefresh: async () => ({ ok: true }) });
  try {
    // Upward scroll
    fx.scrollEl.dispatchEvent(
      createMockTouchEvent('touchstart', {
        touches: [{ clientX: 100, clientY: 200 }],
        target: fx.childEl,
      })
    );
    const upEv = createMockTouchEvent('touchmove', {
      touches: [{ clientX: 100, clientY: 185 }],
      target: fx.childEl,
    });
    fx.scrollEl.dispatchEvent(upEv);
    assert.equal(upEv.defaultPrevented, false);
    assert.equal(fx.controller.isActive(), false);
    fx.scrollEl.dispatchEvent(
      createMockTouchEvent('touchend', { target: fx.childEl })
    );

    // Horizontal swipe
    fx.scrollEl.dispatchEvent(
      createMockTouchEvent('touchstart', {
        touches: [{ clientX: 100, clientY: 200 }],
        target: fx.childEl,
      })
    );
    const horizEv = createMockTouchEvent('touchmove', {
      touches: [{ clientX: 140, clientY: 210 }],
      target: fx.childEl,
    });
    fx.scrollEl.dispatchEvent(horizEv);
    assert.equal(horizEv.defaultPrevented, false);
    assert.equal(fx.controller.isActive(), false);
    fx.scrollEl.dispatchEvent(
      createMockTouchEvent('touchend', { target: fx.childEl })
    );

    // Multi-touch cancels active pull
    fx.scrollEl.dispatchEvent(
      createMockTouchEvent('touchstart', {
        touches: [{ clientX: 100, clientY: 100 }],
        target: fx.childEl,
      })
    );
    fx.scrollEl.dispatchEvent(
      createMockTouchEvent('touchmove', {
        touches: [{ clientX: 100, clientY: 140 }],
        target: fx.childEl,
      })
    );
    assert.equal(fx.controller.isActive(), true);
    fx.scrollEl.dispatchEvent(
      createMockTouchEvent('touchmove', {
        touches: [
          { clientX: 100, clientY: 140 },
          { clientX: 150, clientY: 140 },
        ],
        target: fx.childEl,
      })
    );
    assert.equal(fx.controller.isActive(), false);
  } finally {
    fx.controller.cleanup();
    fx.restoreDoc();
  }
});

test('setupPullToRefresh runs full refresh lifecycle, suppresses post-drag click, and resets transform', async () => {
  let refreshCount = 0;
  const fx = createPtrFixture({
    onRefresh: async () => {
      refreshCount += 1;
      return { ok: true, reloading: false };
    },
  });

  try {
    // Pull from top header element as well as scrollEl
    fx.headerEl.dispatchEvent(
      createMockTouchEvent('touchstart', {
        touches: [{ clientX: 120, clientY: 20 }],
        target: fx.headerEl,
      })
    );
    // Cross slop
    const startPullEv = createMockTouchEvent('touchmove', {
      touches: [{ clientX: 120, clientY: 32 }],
      target: fx.headerEl,
    });
    fx.headerEl.dispatchEvent(startPullEv);
    assert.equal(startPullEv.defaultPrevented, true);
    assert.equal(fx.controller.isActive(), true);
    assert.equal(fx.indicatorEl.getAttribute('aria-hidden'), 'false');

    // Drag past threshold
    const armedEv = createMockTouchEvent('touchmove', {
      touches: [{ clientX: 120, clientY: 220 }],
      target: fx.headerEl,
    });
    fx.headerEl.dispatchEvent(armedEv);
    assert.equal(fx.indicatorEl.classList.contains('ptr-indicator--ready'), true);
    assert.equal(fx.labelEl.textContent, 'RELEASE TO REFRESH');

    // Release triggers refresh
    fx.headerEl.dispatchEvent(
      createMockTouchEvent('touchend', { target: fx.headerEl })
    );
    assert.equal(fx.controller.isActive(), false);
    assert.equal(fx.controller.isRefreshing(), true);
    assert.equal(
      fx.indicatorEl.classList.contains('ptr-indicator--refreshing'),
      true
    );
    assert.equal(fx.labelEl.textContent, 'REFRESHING...');

    // Accidental click right after drag release is suppressed
    const clickEv = createMockTouchEvent('click', { target: fx.headerEl });
    fx.headerEl.dispatchEvent(clickEv, true);
    assert.equal(clickEv.defaultPrevented, true);
    assert.equal(clickEv.propagationStopped, true);

    await new Promise((r) => setTimeout(r, 25));
    assert.equal(refreshCount, 1);
    assert.equal(fx.indicatorEl.classList.contains('ptr-indicator--done'), true);
    assert.equal(fx.labelEl.textContent, 'UPDATED');

    await new Promise((r) => setTimeout(r, 45));
    assert.equal(fx.controller.isRefreshing(), false);
    assert.equal(fx.contentEl.style.transform, '');
    assert.equal(fx.indicatorEl.style.visibility, 'hidden');
    assert.equal(fx.indicatorEl.getAttribute('aria-hidden'), 'true');
  } finally {
    fx.controller.cleanup();
    fx.restoreDoc();
  }
});

test('setupPullToRefresh handles offline failure and reloading state', async () => {
  const fxOffline = createPtrFixture({
    onRefresh: async () => ({ ok: false }),
  });

  try {
    fxOffline.scrollEl.dispatchEvent(
      createMockTouchEvent('touchstart', {
        touches: [{ clientX: 100, clientY: 20 }],
        target: fxOffline.childEl,
      })
    );
    fxOffline.scrollEl.dispatchEvent(
      createMockTouchEvent('touchmove', {
        touches: [{ clientX: 100, clientY: 32 }],
        target: fxOffline.childEl,
      })
    );
    fxOffline.scrollEl.dispatchEvent(
      createMockTouchEvent('touchmove', {
        touches: [{ clientX: 100, clientY: 220 }],
        target: fxOffline.childEl,
      })
    );
    fxOffline.scrollEl.dispatchEvent(
      createMockTouchEvent('touchend', { target: fxOffline.childEl })
    );

    await new Promise((r) => setTimeout(r, 25));
    assert.equal(
      fxOffline.indicatorEl.classList.contains('ptr-indicator--offline'),
      true
    );
    assert.equal(fxOffline.labelEl.textContent, 'OFFLINE — CACHED DATA');

    await new Promise((r) => setTimeout(r, 45));
    assert.equal(fxOffline.controller.isRefreshing(), false);
    assert.equal(fxOffline.contentEl.style.transform, '');
  } finally {
    fxOffline.controller.cleanup();
    fxOffline.restoreDoc();
  }

  const fxReload = createPtrFixture({
    onRefresh: async () => ({ ok: true, reloading: true }),
    timings: { reloadFallbackMs: 60 },
  });

  try {
    fxReload.scrollEl.dispatchEvent(
      createMockTouchEvent('touchstart', {
        touches: [{ clientX: 100, clientY: 20 }],
        target: fxReload.childEl,
      })
    );
    fxReload.scrollEl.dispatchEvent(
      createMockTouchEvent('touchmove', {
        touches: [{ clientX: 100, clientY: 32 }],
        target: fxReload.childEl,
      })
    );
    fxReload.scrollEl.dispatchEvent(
      createMockTouchEvent('touchmove', {
        touches: [{ clientX: 100, clientY: 220 }],
        target: fxReload.childEl,
      })
    );
    fxReload.scrollEl.dispatchEvent(
      createMockTouchEvent('touchend', { target: fxReload.childEl })
    );

    await new Promise((r) => setTimeout(r, 5));
    assert.equal(fxReload.labelEl.textContent, 'UPDATING APP...');
    assert.equal(fxReload.controller.isRefreshing(), true);

    // Fallback collapse if reload was blocked
    await new Promise((r) => setTimeout(r, 95));
    assert.equal(fxReload.controller.isRefreshing(), false);
  } finally {
    fxReload.controller.cleanup();
    fxReload.restoreDoc();
  }
});

test('setupPullToRefresh cleanup detaches all listeners cleanly', () => {
  const fx = createPtrFixture({ onRefresh: async () => ({ ok: true }) });
  assert.equal(fx.scrollEl.listenerCount('touchstart'), 1);
  assert.equal(fx.scrollEl.listenerCount('touchmove'), 1);
  assert.equal(fx.scrollEl.listenerCount('click', true), 1);
  assert.equal(fx.headerEl.listenerCount('touchstart'), 1);

  fx.controller.cleanup();
  assert.equal(fx.scrollEl.listenerCount('touchstart'), 0);
  assert.equal(fx.scrollEl.listenerCount('touchmove'), 0);
  assert.equal(fx.scrollEl.listenerCount('touchend'), 0);
  assert.equal(fx.scrollEl.listenerCount('touchcancel'), 0);
  assert.equal(fx.scrollEl.listenerCount('click', true), 0);
  assert.equal(fx.headerEl.listenerCount('touchstart'), 0);
  fx.restoreDoc();
});
