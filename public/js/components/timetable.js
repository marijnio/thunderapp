import { apiFetch } from '../api.js';
import {
  getSlotStatus,
  isSlotDone,
  PARTY_TOTAL_MINUTES,
  resolvePartyTime,
} from '../partyTime.js';
import {
  buildFinishedSetRankings,
  formatRatingAverage,
  getRatingLabel,
  getSlotRatingSummary,
  getUnratedDoneSlots,
  MAX_SET_RATING,
  MIN_SET_RATING,
} from '../setRatings.js';
import { store } from '../state.js';
import {
  escapeHtml,
  getTrackPoints,
  safeExternalUrl,
} from '../utils.js';
import { renderAvatar } from './avatar.js';
import { showStatusToast } from './notifications.js';
import {
  bindPlayButtons,
  renderTrackArt,
  syncPlayButtons,
} from './spotifyPlayer.js';

const PX_PER_MIN = 2.0;
const TOTAL_MINUTES = PARTY_TOTAL_MINUTES; // 20:00 -> 07:00
const TIMELINE_HEIGHT = TOTAL_MINUTES * PX_PER_MIN;

const STAR_SVG = `<svg class="star-picker-icon" width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="miter" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;

let tickInterval = null;
let activeContainer = null;
let activeModalSlotId = null;
let activeModalSlot = null;
const ratingRequestSeq = new Map();

function formatOffsetToClock(offsetMin) {
  const clamped = Math.max(0, Math.min(TOTAL_MINUTES, Math.round(offsetMin)));
  const totalMinutesFromMidnight = (20 * 60 + clamped) % (24 * 60);
  const hh = String(Math.floor(totalMinutesFromMidnight / 60)).padStart(2, '0');
  const mm = String(totalMinutesFromMidnight % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function getKnownSlots(timetableData = null) {
  if (Array.isArray(timetableData?.slots) && timetableData.slots.length > 0) {
    return timetableData.slots;
  }
  if (
    Array.isArray(store.state.timetable?.slots) &&
    store.state.timetable.slots.length > 0
  ) {
    return store.state.timetable.slots;
  }
  if (
    Array.isArray(store.state.timetableSlots) &&
    store.state.timetableSlots.length > 0
  ) {
    return store.state.timetableSlots;
  }
  return [];
}

function getCurrentPartyTime(slots, timetableData = null) {
  const eventDate = store.state.eventConfig?.eventDate ?? timetableData?.eventDate;
  const eventTimezone =
    store.state.eventConfig?.eventTimezone ??
    timetableData?.eventTimezone ??
    'Europe/Amsterdam';
  const partyTimeOverrideMin =
    store.state.eventConfig?.partyTimeOverrideMin !== undefined
      ? store.state.eventConfig.partyTimeOverrideMin
      : timetableData?.partyTimeOverrideMin ?? null;

  return resolvePartyTime({
    eventDate,
    eventTimezone,
    partyTimeOverrideMin,
    nowMs: Date.now() + (store.state.serverTimeOffsetMs || 0),
    slots,
  });
}

function renderStarPicker(slot, currentRating, { compact = false } = {}) {
  const stars = [];
  for (let n = MIN_SET_RATING; n <= MAX_SET_RATING; n++) {
    const isFilled = Number.isInteger(currentRating) && n <= currentRating;
    const isSelected = Number.isInteger(currentRating) && n === currentRating;
    const label = getRatingLabel(n);
    stars.push(`
      <button
        type="button"
        role="radio"
        aria-checked="${isSelected ? 'true' : 'false'}"
        aria-label="${n} ${n === 1 ? 'star' : 'stars'}${label ? ` — ${label}` : ''}"
        class="star-picker-btn${isFilled ? ' is-filled' : ''}${isSelected ? ' is-selected' : ''}"
        data-rate-slot="${slot.id}"
        data-rate-value="${n}"
        data-no-ptr
      >
        ${STAR_SVG}
        <span class="star-picker-num">${n}</span>
      </button>
    `);
  }

  return `
    <div
      class="star-picker${compact ? ' star-picker--compact' : ''}"
      role="radiogroup"
      aria-label="Rate ${escapeHtml(slot.artist)} from 1 to 10 stars"
      data-star-picker-slot="${slot.id}"
      data-no-ptr
    >
      ${stars.join('')}
    </div>
  `;
}

function renderCrewBreakdownRows(summary) {
  const ratings = Array.isArray(summary?.ratings) ? summary.ratings : [];
  if (ratings.length === 0) return '';
  const currentUserId = store.state.user?.id;

  return `
    <div class="modal-crew-ratings">
      ${ratings
        .map((r) => {
          const isMe = Boolean(currentUserId && r.userId === currentUserId);
          const displayName = r.displayName || r.username;
          const pct = Math.max(0, Math.min(100, Math.round((r.rating / 10) * 100)));
          return `
            <div class="modal-crew-rating-row${isMe ? ' modal-crew-rating-row--me' : ''}">
              <div class="modal-crew-rating-user">
                ${renderAvatar({
                  username: displayName,
                  avatarUrl: r.avatarUrl || '',
                  size: 28,
                  isMe,
                })}
                <span class="modal-crew-rating-name">${escapeHtml(displayName)}</span>
                ${isMe ? `<span class="badge badge-yellow" style="padding:1px 5px;font-size:9px;">YOU</span>` : ''}
              </div>
              <div class="modal-crew-rating-right">
                <div class="modal-crew-rating-score font-mono">${r.rating}/10 ★</div>
                <div class="modal-crew-rating-bar">
                  <div class="modal-crew-rating-bar-fill" style="width:${pct}%"></div>
                </div>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function buildModalStatusBadgeHtml(status) {
  if (status === 'done') {
    return `<span class="badge badge-dark">DONE</span>`;
  }
  if (status === 'live') {
    return `<span class="badge badge-yellow">LIVE</span>`;
  }
  return `<span class="badge badge-dark">UPCOMING</span>`;
}

function buildModalRatingSectionHtml(slot, partyTime, summary) {
  const status = getSlotStatus(slot, partyTime);
  const avgStr = formatRatingAverage(summary.average);
  const myRating = summary.myRating;
  const myLabel = myRating ? getRatingLabel(myRating) : '';
  const crewRows = renderCrewBreakdownRows(summary);

  if (status === 'done') {
    const headlineHtml =
      summary.count > 0
        ? `<div class="modal-rating-headline">
             <span class="font-display" style="font-size:18px;font-weight:800;letter-spacing:0.04em;">
               CREW SCORE: <span style="color:var(--yellow);">★ ${avgStr}/10</span>
             </span>
             <span class="badge badge-dark">${summary.count} ${summary.count === 1 ? 'VOTE' : 'VOTES'}</span>
           </div>`
        : `<div class="modal-rating-headline">
             <span class="font-display" style="font-size:17px;font-weight:800;letter-spacing:0.04em;color:var(--muted);">
               NO RATINGS YET — BE THE FIRST TO RATE
             </span>
           </div>`;

    return `
      <div class="modal-rating-section">
        ${headlineHtml}
        <div class="set-rating-picker-header">
          <div class="font-mono" style="font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;">
            ${
              myRating
                ? `YOUR RATING: <span style="color:var(--yellow);">${myRating}/10 · ${escapeHtml(myLabel)}</span>`
                : 'RATE THIS SET (1–10 STARS)'
            }
          </div>
          ${
            myRating
              ? `<button type="button" class="set-rating-clear-btn" data-clear-rating-slot="${slot.id}" data-no-ptr>CLEAR</button>`
              : ''
          }
        </div>
        ${renderStarPicker(slot, myRating, { compact: false })}
        <div id="slot-modal-rating-error" class="form-error" style="margin-top:8px;margin-bottom:0;" hidden></div>
        ${crewRows}
      </div>
    `;
  }

  const lockMsg =
    status === 'live'
      ? `SET LIVE NOW — 1–10 STAR RATING UNLOCKS AT ${escapeHtml(slot.endTime)}`
      : `UPCOMING SET — 1–10 STAR RATING UNLOCKS AFTER ${escapeHtml(slot.endTime)}`;

  return `
    <div class="modal-rating-section">
      <div class="modal-rating-locked font-mono">
        ★ ${lockMsg}
      </div>
      ${
        summary.count > 0
          ? `<div class="font-mono" style="font-size:11px;color:var(--muted);margin-top:8px;">
               PREVIOUS CREW RATINGS (${summary.count} · AVG ★ ${avgStr}/10):
             </div>
             ${crewRows}`
          : ''
      }
    </div>
  `;
}

function showRatingError(slotId, message, { inModal = false } = {}) {
  if (typeof document === 'undefined') return;
  if (inModal || activeModalSlotId === slotId) {
    const modalErr = document.getElementById('slot-modal-rating-error');
    if (modalErr) {
      modalErr.textContent = message;
      modalErr.hidden = false;
    }
  }
  const inlineErr = activeContainer?.querySelector?.(
    `[data-rating-error="${slotId}"]`
  );
  if (inlineErr) {
    inlineErr.textContent = message;
    inlineErr.hidden = false;
  }
  if (!document.getElementById('slot-modal-rating-error') && !inlineErr) {
    showStatusToast(message, { variant: 'error', durationMs: 3000 });
  }
}

function refreshOpenModalRatingSection() {
  if (typeof document === 'undefined' || activeModalSlotId === null) return;
  const sectionEl = document.getElementById('slot-modal-rating-section');
  if (!sectionEl) return;

  const slots = getKnownSlots();
  const latestSlot =
    slots.find((s) => s.id === activeModalSlotId) || activeModalSlot;
  if (!latestSlot) return;
  activeModalSlot = latestSlot;

  const partyTime = getCurrentPartyTime(slots, store.state.timetable);
  const summary = getSlotRatingSummary(latestSlot, store.state.setRatings);

  const badgeEl = document.getElementById('slot-modal-status-badge');
  if (badgeEl) {
    badgeEl.innerHTML = buildModalStatusBadgeHtml(
      getSlotStatus(latestSlot, partyTime)
    );
  }

  sectionEl.innerHTML = buildModalRatingSectionHtml(
    latestSlot,
    partyTime,
    summary
  );
  bindStarPickers(sectionEl, [latestSlot], { inModal: true });
}

function applySetRatingsResponse(setRatings) {
  const nextSetRatings = {
    ...(store.state.setRatings || {}),
    ...(setRatings && typeof setRatings === 'object' ? setRatings : {}),
  };

  let nextTimetable = store.state.timetable;
  if (nextTimetable && Array.isArray(nextTimetable.slots)) {
    nextTimetable = {
      ...nextTimetable,
      setRatings: nextSetRatings,
      slots: nextTimetable.slots.map((s) => ({
        ...s,
        ratingSummary:
          nextSetRatings[s.id] ??
          nextSetRatings[String(s.id)] ??
          s.ratingSummary,
      })),
    };
  }

  store.setState({
    setRatings: nextSetRatings,
    timetable: nextTimetable,
  });
  store.saveSnapshot();

  if (store.listeners.size === 0) {
    updateTimetableView();
  }
}

async function submitSlotRating(slot, value, { inModal = false } = {}) {
  const nextSeq = (ratingRequestSeq.get(slot.id) || 0) + 1;
  ratingRequestSeq.set(slot.id, nextSeq);

  try {
    const res = await apiFetch(`/api/timetable/slots/${slot.id}/rating`, {
      method: 'PUT',
      body: { rating: value },
    });
    if (ratingRequestSeq.get(slot.id) !== nextSeq) return;
    if (res?.setRatings) {
      applySetRatingsResponse(res.setRatings);
    } else if (res?.ratingSummary) {
      applySetRatingsResponse({ [slot.id]: res.ratingSummary });
    }
    showStatusToast(`RATED ${slot.artist} · ${value}/10 ★`, {
      variant: 'success',
      durationMs: 2000,
    });
  } catch (err) {
    if (ratingRequestSeq.get(slot.id) !== nextSeq) return;
    updateTimetableView();
    showRatingError(
      slot.id,
      err.message || 'Could not save rating right now',
      { inModal }
    );
  }
}

async function clearSlotRating(slot, { inModal = false } = {}) {
  const nextSeq = (ratingRequestSeq.get(slot.id) || 0) + 1;
  ratingRequestSeq.set(slot.id, nextSeq);

  try {
    const res = await apiFetch(`/api/timetable/slots/${slot.id}/rating`, {
      method: 'DELETE',
    });
    if (ratingRequestSeq.get(slot.id) !== nextSeq) return;
    if (res?.setRatings) {
      applySetRatingsResponse(res.setRatings);
    } else if (res?.ratingSummary) {
      applySetRatingsResponse({ [slot.id]: res.ratingSummary });
    }
    showStatusToast(`RATING CLEARED · ${slot.artist}`, {
      variant: 'info',
      durationMs: 2000,
    });
  } catch (err) {
    if (ratingRequestSeq.get(slot.id) !== nextSeq) return;
    updateTimetableView();
    showRatingError(
      slot.id,
      err.message || 'Could not clear rating right now',
      { inModal }
    );
  }
}

function bindStarPickers(scopeEl, slots, { inModal = false } = {}) {
  if (!scopeEl) return;

  scopeEl.querySelectorAll('.star-picker').forEach((picker) => {
    const buttons = Array.from(picker.querySelectorAll('.star-picker-btn'));
    const slotId = Number(picker.dataset.starPickerSlot);
    const slot = slots.find((s) => s.id === slotId);

    const clearHover = () => {
      buttons.forEach((b) => b.classList.remove('is-hover-fill'));
    };

    picker.addEventListener?.('pointerleave', clearHover);

    buttons.forEach((btn) => {
      const val = Number(btn.dataset.rateValue);
      btn.addEventListener?.('pointerenter', (e) => {
        if (e?.pointerType && e.pointerType !== 'mouse') return;
        buttons.forEach((b) => {
          b.classList.toggle(
            'is-hover-fill',
            Number(b.dataset.rateValue) <= val
          );
        });
      });

      btn.addEventListener('click', () => {
        if (!slot || !Number.isInteger(val)) return;
        buttons.forEach((b) => {
          const bVal = Number(b.dataset.rateValue);
          b.classList.toggle('is-filled', bVal <= val);
          b.classList.toggle('is-selected', bVal === val);
          b.setAttribute('aria-checked', bVal === val ? 'true' : 'false');
        });
        submitSlotRating(slot, val, { inModal });
      });
    });
  });

  scopeEl.querySelectorAll('[data-clear-rating-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const slotId = Number(btn.dataset.clearRatingSlot);
      const slot = slots.find((s) => s.id === slotId);
      if (slot) {
        clearSlotRating(slot, { inModal });
      }
    });
  });
}

function openSlotModal(slot) {
  if (typeof document === 'undefined') return;
  const root = document.getElementById('inspect-modal-root');
  if (!root) return;

  const slots = getKnownSlots();
  const partyTime = getCurrentPartyTime(slots, store.state.timetable);
  const status = getSlotStatus(slot, partyTime);
  const summary = getSlotRatingSummary(slot, store.state.setRatings);

  activeModalSlotId = slot.id;
  activeModalSlot = slot;

  let keyHandler = null;
  const close = () => {
    if (keyHandler) {
      document.removeEventListener('keydown', keyHandler);
      keyHandler = null;
    }
    activeModalSlotId = null;
    activeModalSlot = null;
    root.innerHTML = '';
  };

  const picks = slot.matchingPicks || [];
  const listIntro = slot.isShow
    ? `Mystery slot (${escapeHtml(slot.startTime)} — ${escapeHtml(slot.endTime)}) — crew predictions:`
    : `Tracks the crew thinks ${escapeHtml(slot.artist)} will play:`;

  root.innerHTML = `
    <div class="modal-backdrop" id="slot-modal-backdrop">
      <div class="modal-panel" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div style="min-width:0;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <h3 class="modal-title">${escapeHtml(slot.artist)}</h3>
              <span id="slot-modal-status-badge">${buildModalStatusBadgeHtml(status)}</span>
            </div>
            <div class="font-mono" style="font-size:13px;color:var(--yellow);">
              ${escapeHtml(slot.startTime)} — ${escapeHtml(slot.endTime)} · ORDER
            </div>
          </div>
          <button id="slot-modal-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
        </div>

        <div id="slot-modal-rating-section">
          ${buildModalRatingSectionHtml(slot, partyTime, summary)}
        </div>

        <div class="modal-section-divider"></div>
        <h4 class="modal-section-title">TRACK PREDICTIONS (${picks.length})</h4>

        ${
          picks.length === 0
            ? slot.isShow
              ? `
          <div class="empty-state" style="border-color:var(--yellow);">
            <div class="empty-state-title" style="color:var(--yellow);">???</div>
            <p style="margin:0;">Mystery slot between 02:00 and 02:30 — nobody has predicted a track for this set yet.</p>
          </div>
        `
              : `
          <div class="empty-state">
            <div class="empty-state-title">NO TRACKS PREDICTED YET</div>
            <p style="margin:0;">Nobody has tagged a track for ${escapeHtml(slot.artist)} yet. Pick a set on your tracks in My Tracks!</p>
          </div>
        `
            : `
          <p class="page-description" style="margin-bottom:10px;font-size:13px;color:var(--muted);">
            ${listIntro}
          </p>
          <div class="track-list">
            ${picks
              .map((p) => {
                const safeUrl = safeExternalUrl(p.listenUrl);
                const playBtn = p.spotifyTrackId
                  ? `<button type="button" class="badge badge-yellow-outline track-play-btn" data-play-spotify="${escapeHtml(p.spotifyTrackId)}">▶ SPOTIFY PREVIEW</button>`
                  : safeUrl
                    ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="badge badge-yellow-outline">▶ LISTEN ↗</a>`
                    : '';
                const globalCount = p.globalPickedByCount ?? p.pickedByCount ?? 1;
                const pts = getTrackPoints({ ...p, pickedByCount: globalCount });
                const ptsBadge = `<span class="badge ${globalCount <= 1 ? 'badge-solo' : 'badge-shared'}">${pts} ${pts === 1 ? 'PT' : 'PTS'} · ${globalCount <= 1 ? 'SOLO' : `${globalCount} PICKS`}</span>`;
                return `
                <div class="track-card ${p.playedCount > 0 ? 'track-card--played' : ''}" style="padding:12px;">
                  <div class="track-main">
                    <div class="track-row-with-art" style="flex:1;">
                      ${renderTrackArt(p, { size: 52 })}
                      <div style="min-width:0;flex:1;">
                        <div class="track-artist" style="font-size:19px;">${escapeHtml(p.artist)}</div>
                        <div class="track-title">${escapeHtml(p.title)}</div>
                      </div>
                    </div>
                    ${p.playedCount > 0 ? `<span class="played-stamp" style="font-size:13px;">HEARD IT!</span>` : ''}
                  </div>
                  <div class="track-meta-row">
                    ${ptsBadge}
                    <span class="badge badge-dark">
                      PREDICTED BY: ${escapeHtml(p.pickedByUsers.join(', '))}
                    </span>
                    ${playBtn}
                  </div>
                </div>
              `;
              })
              .join('')}
          </div>
        `
        }
      </div>
    </div>
  `;

  bindStarPickers(root, [slot], { inModal: true });
  bindPlayButtons(root, picks);
  syncPlayButtons();
  root.querySelector('#slot-modal-close')?.addEventListener('click', close);
  root.querySelector('#slot-modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'slot-modal-backdrop') close();
  });
  keyHandler = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', keyHandler);
}

function findGaps(slots) {
  const gaps = [];
  for (let i = 0; i < slots.length - 1; i++) {
    const current = slots[i];
    const next = slots[i + 1];
    if (next.startOffsetMin > current.endOffsetMin) {
      gaps.push({
        startOffsetMin: current.endOffsetMin,
        endOffsetMin: next.startOffsetMin,
        startTime: current.endTime,
        endTime: next.startTime,
      });
    }
  }
  return gaps;
}

function buildRatingsViewHtml({ slots, partyTime, setRatingsMap, ratingsSort }) {
  const doneSlots = slots.filter((s) => isSlotDone(s, partyTime));
  const myRatedCount = doneSlots.filter((s) => {
    const summary = getSlotRatingSummary(s, setRatingsMap);
    return summary.myRating !== null && summary.myRating !== undefined;
  }).length;
  const currentSlot = partyTime.currentSlot;
  const currentUserId = store.state.user?.id;

  const toolbarHtml = `
    <div class="set-ratings-toolbar">
      <div class="set-ratings-stats font-mono">
        <span>FINISHED: <strong style="color:var(--text);">${doneSlots.length}/${slots.length}</strong></span>
        <span>·</span>
        <span>YOUR RATINGS: <strong style="color:var(--yellow);">${myRatedCount}/${doneSlots.length}</strong></span>
      </div>
      ${
        doneSlots.length > 1
          ? `
        <div class="set-ratings-sort-group" role="group" aria-label="Sort finished sets">
          <button
            type="button"
            class="set-ratings-sort-btn ${ratingsSort === 'top' ? 'active' : ''}"
            data-ratings-sort="top"
          >
            TOP RATED
          </button>
          <button
            type="button"
            class="set-ratings-sort-btn ${ratingsSort === 'order' ? 'active' : ''}"
            data-ratings-sort="order"
          >
            LINEUP ORDER
          </button>
        </div>
      `
          : ''
      }
    </div>
  `;

  if (doneSlots.length === 0) {
    const openerEnd = slots[0]?.endTime || '21:00';
    return `
      ${toolbarHtml}
      <div class="empty-state">
        <div class="empty-state-title">NO FINISHED SETS YET</div>
        <p style="margin:0;">
          1–10 star ratings unlock automatically once each set finishes (starting after ${escapeHtml(openerEnd)}).
        </p>
        ${
          currentSlot
            ? `<p style="margin:10px 0 0;color:var(--yellow);font-size:13px;font-weight:700;">LIVE NOW: ${escapeHtml(currentSlot.artist)} (${escapeHtml(currentSlot.startTime)} — ${escapeHtml(currentSlot.endTime)})</p>`
            : ''
        }
      </div>
    `;
  }

  const rankings = buildFinishedSetRankings(
    slots,
    partyTime,
    setRatingsMap,
    ratingsSort
  );

  const cardsHtml = rankings
    .map(({ slot, ratingSummary, rank }) => {
      const avgStr = formatRatingAverage(ratingSummary.average);
      const isRated = ratingSummary.count > 0 && ratingSummary.average !== null;
      const pct = isRated
        ? Math.min(100, Math.round((Number(ratingSummary.average) / 10) * 100))
        : 0;
      const myRating = ratingSummary.myRating;
      const myLabel = myRating ? getRatingLabel(myRating) : '';
      const picksCount = slot.matchingPicks?.length || 0;
      const ratings = Array.isArray(ratingSummary.ratings)
        ? ratingSummary.ratings
        : [];

      return `
        <div class="set-rating-card ${isRated ? 'set-rating-card--rated' : ''}" data-rating-card-slot="${slot.id}">
          <div class="set-rating-header">
            <div class="set-rating-left">
              <span class="set-rating-rank ${rank === 1 ? 'set-rating-rank--top' : ''}">
                ${rank !== null ? `#${rank}` : '—'}
              </span>
              <div class="set-rating-info">
                <div class="set-rating-artist-row">
                  <span class="set-rating-artist">${escapeHtml(slot.artist)}</span>
                  ${slot.isShow ? `<span class="badge badge-yellow" style="font-size:10px;padding:2px 6px;">SHOW</span>` : ''}
                </div>
                <div class="set-rating-time font-mono">
                  ${escapeHtml(slot.startTime)} — ${escapeHtml(slot.endTime)} · ORDER
                </div>
              </div>
            </div>
            <div class="set-rating-avg-block">
              <span class="set-rating-avg-label font-mono">
                ${isRated ? `AVG · ${ratingSummary.count} ${ratingSummary.count === 1 ? 'VOTE' : 'VOTES'}` : 'UNRATED'}
              </span>
              <div class="set-rating-avg-num font-mono">
                ${
                  isRated
                    ? `<span class="set-rating-avg-value">★ ${avgStr}</span><span class="set-rating-denom">/10</span>`
                    : `<span class="set-rating-avg-value set-rating-avg-value--empty">--</span>`
                }
              </div>
            </div>
          </div>

          <div class="leader-bar">
            <div class="leader-bar-fill" style="width:${pct}%"></div>
          </div>

          <div class="set-rating-picker-block">
            <div class="set-rating-picker-header">
              <div class="font-mono" style="font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;">
                ${
                  myRating
                    ? `YOUR RATING: <span style="color:var(--yellow);">${myRating}/10 · ${escapeHtml(myLabel)}</span>`
                    : 'TAP 1–10 STARS TO RATE'
                }
              </div>
              ${
                myRating
                  ? `<button type="button" class="set-rating-clear-btn" data-clear-rating-slot="${slot.id}" data-no-ptr>CLEAR</button>`
                  : ''
              }
            </div>
            ${renderStarPicker(slot, myRating, { compact: true })}
            <div class="form-error" data-rating-error="${slot.id}" style="margin-top:8px;margin-bottom:0;" hidden></div>
          </div>

          ${
            ratings.length > 0
              ? `
            <div class="set-rating-crew-chips">
              ${ratings
                .map((r) => {
                  const isMe = Boolean(currentUserId && r.userId === currentUserId);
                  const displayName = r.displayName || r.username;
                  return `
                    <span class="set-rating-chip ${isMe ? 'set-rating-chip--me' : ''}">
                      ${renderAvatar({
                        username: displayName,
                        avatarUrl: r.avatarUrl || '',
                        size: 20,
                        isMe,
                      })}
                      <span>${escapeHtml(displayName)}</span>
                      ${isMe ? `<span class="badge badge-yellow" style="padding:1px 4px;font-size:9px;">YOU</span>` : ''}
                      <span class="set-rating-chip-score font-mono">${r.rating}★</span>
                    </span>
                  `;
                })
                .join('')}
            </div>
          `
              : ''
          }

          <button type="button" class="btn btn-dark btn-sm btn-block" data-slot-id="${slot.id}">
            TRACK PREDICTIONS (${picksCount}) & DETAILS
          </button>
        </div>
      `;
    })
    .join('');

  let nextUnlockHtml = '';
  if (doneSlots.length < slots.length) {
    if (currentSlot) {
      nextUnlockHtml = `
        <div class="set-ratings-next-note font-mono">
          NEXT TO UNLOCK: ${escapeHtml(currentSlot.artist)} finishes at ${escapeHtml(currentSlot.endTime)}
        </div>
      `;
    } else {
      const nextUpcoming = slots.find(
        (s) => getSlotStatus(s, partyTime) === 'upcoming'
      );
      if (nextUpcoming) {
        nextUnlockHtml = `
          <div class="set-ratings-next-note font-mono">
            NEXT TO UNLOCK: ${escapeHtml(nextUpcoming.artist)} (${escapeHtml(nextUpcoming.startTime)} — ${escapeHtml(nextUpcoming.endTime)})
          </div>
        `;
      }
    }
  }

  return `
    ${toolbarHtml}
    <div class="set-ratings-list">
      ${cardsHtml}
    </div>
    ${nextUnlockHtml}
  `;
}

function drawTimetable(container, data) {
  const { slots } = data;
  const eventDate = store.state.eventConfig?.eventDate ?? data.eventDate;
  const eventTimezone =
    store.state.eventConfig?.eventTimezone ?? data.eventTimezone;
  const partyTime = getCurrentPartyTime(slots, data);

  const activeOffsetMin = partyTime.offsetMin;
  const activeClock = partyTime.clock;
  const currentSlot = partyTime.currentSlot;
  const setRatingsMap = store.state.setRatings || data.setRatings || {};
  const timetableView =
    store.state.timetableView === 'ratings' ? 'ratings' : 'timeline';
  const ratingsSort = store.state.ratingsSort === 'order' ? 'order' : 'top';
  const doneSlots = slots.filter((s) => isSlotDone(s, partyTime));
  const unratedDone = getUnratedDoneSlots(slots, partyTime, setRatingsMap);

  let headlineText = 'STARTS AT 20:00';
  if (partyTime.isOverride) {
    if (currentSlot) {
      headlineText = `TEST TIME ${activeClock} — LIVE: ${currentSlot.artist}`;
    } else if (partyTime.mode === 'after') {
      headlineText = `TEST TIME ${activeClock} — FRIDAY ORDER COMPLETE`;
    } else {
      headlineText = `TEST TIME ${activeClock} — CHANGEOVER`;
    }
  } else if (partyTime.mode === 'live') {
    headlineText = currentSlot
      ? `LIVE NOW: ${currentSlot.artist}`
      : `LIVE ${activeClock} — CHANGEOVER`;
  } else if (partyTime.mode === 'after') {
    headlineText = 'FRIDAY ORDER COMPLETE';
  } else if (eventDate) {
    headlineText = `STARTS ${eventDate} AT 20:00`;
  }

  const hourMarks = [];
  for (let m = 0; m <= TOTAL_MINUTES; m += 60) {
    hourMarks.push({ offsetMin: m, label: formatOffsetToClock(m) });
  }
  const gaps = findGaps(slots);

  let bodyHtml = '';
  if (timetableView === 'ratings') {
    bodyHtml = buildRatingsViewHtml({
      slots,
      partyTime,
      setRatingsMap,
      ratingsSort,
    });
  } else {
    const calloutHtml =
      unratedDone.length === 1
        ? `
        <div class="rate-callout-strip">
          <div class="rate-callout-text">
            ★ <strong>${escapeHtml(unratedDone[0].artist)}</strong> FINISHED — RATE THIS SET
          </div>
          <button
            id="quick-rate-single-btn"
            type="button"
            class="btn btn-yellow btn-sm"
            data-quick-rate-slot="${unratedDone[0].id}"
          >
            RATE 1–10
          </button>
        </div>
      `
        : unratedDone.length > 1
          ? `
        <div class="rate-callout-strip">
          <div class="rate-callout-text">
            ★ <strong>${unratedDone.length}</strong> FINISHED SETS READY TO RATE
          </div>
          <button
            id="quick-rate-all-btn"
            type="button"
            class="btn btn-yellow btn-sm"
          >
            RATE SETS
          </button>
        </div>
      `
          : '';

    bodyHtml = `
      ${calloutHtml}
      <h2 class="timetable-stage-title">ORDER</h2>

      <div class="timeline-viewport" style="height:${TIMELINE_HEIGHT}px;">
        <div class="timeline-hours">
          ${hourMarks
            .map(
              (h) => `
            <div class="timeline-hour-label" style="top:${h.offsetMin * PX_PER_MIN}px;">
              ${h.label}
            </div>
          `
            )
            .join('')}
        </div>

        <div class="timeline-track">
          ${hourMarks
            .map(
              (h) => `
            <div class="timeline-grid-line" style="top:${h.offsetMin * PX_PER_MIN}px;"></div>
          `
            )
            .join('')}

          ${gaps
            .map((g) => {
              const top = g.startOffsetMin * PX_PER_MIN;
              const height = Math.max(10, (g.endOffsetMin - g.startOffsetMin) * PX_PER_MIN);
              return `
              <div class="timeline-gap" style="top:${top}px;height:${height}px;">
                ${height >= 24 ? `CHANGEOVER · ${g.startTime} — ${g.endTime}` : ''}
              </div>
            `;
            })
            .join('')}

          ${slots
            .map((slot) => {
              const top = slot.startOffsetMin * PX_PER_MIN;
              const height = (slot.endOffsetMin - slot.startOffsetMin) * PX_PER_MIN - 2;
              const status = getSlotStatus(slot, partyTime);
              const minsLeft =
                status === 'live'
                  ? Math.max(1, Math.ceil(slot.endOffsetMin - activeOffsetMin))
                  : 0;
              const picksCount = slot.matchingPicks?.length || 0;
              const showClass = slot.isShow ? 'timeline-slot--show' : '';

              let ratingPillHtml = '';
              if (status === 'done') {
                const summary = getSlotRatingSummary(slot, setRatingsMap);
                if (summary.count > 0) {
                  const avgStr = formatRatingAverage(summary.average);
                  if (summary.myRating) {
                    ratingPillHtml = `<span class="timeline-slot-rating timeline-slot-rating--rated">★ ${avgStr} (${summary.count}) · YOU ${summary.myRating}</span>`;
                  } else {
                    ratingPillHtml = `<span class="timeline-slot-rating timeline-slot-rating--open">★ ${avgStr} (${summary.count}) · RATE</span>`;
                  }
                } else {
                  ratingPillHtml = `<span class="timeline-slot-rating timeline-slot-rating--cta">★ RATE SET</span>`;
                }
              }

              return `
              <button
                type="button"
                class="timeline-slot timeline-slot--${status} ${showClass}"
                style="top:${top}px;height:${height}px;text-align:left;"
                data-slot-id="${slot.id}"
              >
                <div class="timeline-slot-top">
                  <span class="timeline-slot-artist">${escapeHtml(slot.artist)}</span>
                  <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                    ${
                      status === 'done'
                        ? `<span class="badge badge-dark" style="font-size:10px;padding:2px 6px;">DONE</span>`
                        : status === 'live'
                          ? `<span class="badge badge-yellow" style="font-size:10px;padding:2px 6px;">LIVE · ${minsLeft}M LEFT</span>`
                          : ''
                    }
                    ${
                      picksCount > 0
                        ? `<span class="badge badge-yellow-outline" style="font-size:10px;padding:2px 6px;">${picksCount} PICK${picksCount === 1 ? '' : 'S'}</span>`
                        : ''
                    }
                  </div>
                </div>
                <div class="timeline-slot-bottom">
                  <span class="timeline-slot-time">${escapeHtml(slot.startTime)} — ${escapeHtml(slot.endTime)}</span>
                  ${ratingPillHtml}
                </div>
              </button>
            `;
            })
            .join('')}

          ${
            activeOffsetMin !== null && activeOffsetMin >= 0 && activeOffsetMin <= TOTAL_MINUTES
              ? `
            <div
              id="timeline-now-line"
              class="timeline-now-line"
              style="top:${activeOffsetMin * PX_PER_MIN}px;"
            >
              <span class="timeline-now-pill">NOW ${escapeHtml(activeClock)}</span>
            </div>
          `
              : ''
          }
        </div>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <h1 class="page-title">LINEUP</h1>
        <p class="page-subtitle">Friday Timetable — ${escapeHtml(eventTimezone)}</p>
      </div>
      <span class="badge badge-yellow-outline font-mono">${escapeHtml(activeClock)}</span>
    </div>
    <p class="page-description">Tap any set to see track predictions & rate sets 1–10 stars once they're done.</p>

    <div class="timetable-header-card">
      <div class="timetable-status-row">
        <div>
          <div class="font-display" style="font-size:20px;font-weight:800;color:var(--yellow);">
            ${escapeHtml(headlineText)}
          </div>
          <div style="font-size:12px;color:var(--muted);">
            ${
              partyTime.isOverride
                ? 'Admin party time override active · 20:00 — 07:00'
                : eventDate
                  ? `Event night: ${escapeHtml(eventDate)} · 20:00 — 07:00`
                  : '20:00 — 07:00'
            }
          </div>
        </div>
        ${
          timetableView === 'timeline' && activeOffsetMin !== null
            ? `<button id="jump-to-now-btn" type="button" class="btn btn-yellow btn-sm">JUMP TO NOW</button>`
            : ''
        }
      </div>
    </div>

    <div class="segmented-toggle" role="tablist" aria-label="Lineup view">
      <button
        type="button"
        role="tab"
        aria-selected="${timetableView === 'timeline' ? 'true' : 'false'}"
        class="segmented-btn ${timetableView === 'timeline' ? 'active' : ''}"
        data-timetable-view="timeline"
      >
        TIMELINE
      </button>
      <button
        type="button"
        role="tab"
        aria-selected="${timetableView === 'ratings' ? 'true' : 'false'}"
        class="segmented-btn ${timetableView === 'ratings' ? 'active' : ''}"
        data-timetable-view="ratings"
      >
        SET RATINGS${doneSlots.length > 0 ? ` (${doneSlots.length})` : ''}
      </button>
    </div>

    ${bodyHtml}
  `;

  container.querySelectorAll('[data-timetable-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextView = btn.dataset.timetableView;
      if (!nextView || nextView === store.state.timetableView) return;
      store.setState({ timetableView: nextView });
      if (store.listeners.size === 0) {
        updateTimetableView();
      }
    });
  });

  container.querySelectorAll('[data-ratings-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextSort = btn.dataset.ratingsSort;
      if (!nextSort || nextSort === store.state.ratingsSort) return;
      store.setState({ ratingsSort: nextSort });
      if (store.listeners.size === 0) {
        updateTimetableView();
      }
    });
  });

  container.querySelector('#jump-to-now-btn')?.addEventListener('click', () => {
    const line = container.querySelector('#timeline-now-line');
    line?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  container.querySelector('#quick-rate-single-btn')?.addEventListener('click', (e) => {
    const id = Number(e.currentTarget.dataset.quickRateSlot);
    const slot = slots.find((s) => s.id === id);
    if (slot) openSlotModal(slot);
  });

  container.querySelector('#quick-rate-all-btn')?.addEventListener('click', () => {
    store.setState({ timetableView: 'ratings' });
    if (store.listeners.size === 0) {
      updateTimetableView();
    }
  });

  container.querySelectorAll('[data-slot-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.slotId);
      const slot = slots.find((s) => s.id === id);
      if (slot) openSlotModal(slot);
    });
  });

  if (timetableView === 'ratings') {
    bindStarPickers(container, slots, { inModal: false });
  }
}

export function stopTimetableClock() {
  if (tickInterval) {
    clearInterval(tickInterval);
    tickInterval = null;
  }
  activeContainer = null;
  activeModalSlotId = null;
  activeModalSlot = null;
}

export function updateTimetableView() {
  if (
    activeContainer &&
    store.state.activeTab === 'timetable' &&
    store.state.timetable
  ) {
    drawTimetable(activeContainer, store.state.timetable);
    refreshOpenModalRatingSection();
  }
}

export async function renderTimetable(container) {
  stopTimetableClock();
  activeContainer = container;

  if (store.state.timetable) {
    drawTimetable(container, store.state.timetable);
  } else {
    container.innerHTML = `
      <div class="page-title-row">
        <h1 class="page-title">LINEUP</h1>
      </div>
      <div class="empty-state">Loading Friday Timetable — ORDER...</div>
    `;
  }

  try {
    const fresh = await apiFetch('/api/timetable');
    store.setState({
      timetable: fresh,
      setRatings:
        fresh.setRatings && typeof fresh.setRatings === 'object'
          ? fresh.setRatings
          : store.state.setRatings,
      eventConfig: {
        ...store.state.eventConfig,
        eventDate: fresh.eventDate ?? store.state.eventConfig?.eventDate,
        eventTimezone:
          fresh.eventTimezone ?? store.state.eventConfig?.eventTimezone,
        partyTimeOverrideMin:
          fresh.partyTimeOverrideMin !== undefined
            ? fresh.partyTimeOverrideMin
            : store.state.eventConfig?.partyTimeOverrideMin ?? null,
      },
    });
    store.saveSnapshot();
    if (store.state.activeTab === 'timetable' && activeContainer === container) {
      drawTimetable(container, fresh);
      refreshOpenModalRatingSection();
    }
  } catch (err) {
    if (!store.state.timetable && activeContainer === container) {
      container.innerHTML = `<div class="form-error">${escapeHtml(err.message || 'Could not load timetable')}</div>`;
    }
  }

  if (activeContainer !== container) return;
  if (tickInterval) {
    clearInterval(tickInterval);
  }
  tickInterval = setInterval(() => {
    if (
      activeContainer === container &&
      store.state.activeTab === 'timetable' &&
      store.state.timetable
    ) {
      drawTimetable(container, store.state.timetable);
      refreshOpenModalRatingSection();
    }
  }, 15000);
}
