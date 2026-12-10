import { apiFetch } from '../api.js';
import { PARTY_TOTAL_MINUTES, resolvePartyTime } from '../partyTime.js';
import { store } from '../state.js';
import {
  escapeHtml,
  getTrackPoints,
  safeExternalUrl,
} from '../utils.js';
import {
  bindPlayButtons,
  renderTrackArt,
  syncPlayButtons,
} from './spotifyPlayer.js';

const PX_PER_MIN = 2.0;
const TOTAL_MINUTES = PARTY_TOTAL_MINUTES; // 20:00 -> 07:00
const TIMELINE_HEIGHT = TOTAL_MINUTES * PX_PER_MIN;

let tickInterval = null;
let activeContainer = null;

function formatOffsetToClock(offsetMin) {
  const clamped = Math.max(0, Math.min(TOTAL_MINUTES, Math.round(offsetMin)));
  const totalMinutesFromMidnight = (20 * 60 + clamped) % (24 * 60);
  const hh = String(Math.floor(totalMinutesFromMidnight / 60)).padStart(2, '0');
  const mm = String(totalMinutesFromMidnight % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

function openSlotPicksModal(slot) {
  const root = document.getElementById('inspect-modal-root');
  if (!root) return;

  let keyHandler = null;
  const close = () => {
    if (keyHandler) {
      document.removeEventListener('keydown', keyHandler);
      keyHandler = null;
    }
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
          <div>
            <h3 class="modal-title">${escapeHtml(slot.artist)}</h3>
            <div class="font-mono" style="font-size:13px;color:var(--yellow);">
              ${escapeHtml(slot.startTime)} — ${escapeHtml(slot.endTime)} · ORDER
            </div>
          </div>
          <button id="slot-modal-close" type="button" class="icon-circle-btn" aria-label="Close">✕</button>
        </div>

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

function drawTimetable(container, data) {
  const { slots } = data;
  const eventDate = store.state.eventConfig?.eventDate ?? data.eventDate;
  const eventTimezone =
    store.state.eventConfig?.eventTimezone ?? data.eventTimezone;
  const partyTimeOverrideMin =
    store.state.eventConfig?.partyTimeOverrideMin !== undefined
      ? store.state.eventConfig.partyTimeOverrideMin
      : data.partyTimeOverrideMin ?? null;

  const partyTime = resolvePartyTime({
    eventDate,
    eventTimezone,
    partyTimeOverrideMin,
    nowMs: Date.now() + (store.state.serverTimeOffsetMs || 0),
    slots,
  });

  const activeOffsetMin = partyTime.offsetMin;
  const activeClock = partyTime.clock;
  const currentSlot = partyTime.currentSlot;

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

  container.innerHTML = `
    <div class="page-title-row">
      <div>
        <h1 class="page-title">LINEUP</h1>
        <p class="page-subtitle">Friday Timetable — ${escapeHtml(eventTimezone)}</p>
      </div>
      <span class="badge badge-yellow-outline font-mono">${escapeHtml(activeClock)}</span>
    </div>
    <p class="page-description">Tap any set to see which tracks everyone predicts will be played.</p>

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
          activeOffsetMin !== null
            ? `<button id="jump-to-now-btn" type="button" class="btn btn-yellow btn-sm">JUMP TO NOW</button>`
            : ''
        }
      </div>
    </div>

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
            let status = 'upcoming';
            if (activeOffsetMin !== null) {
              if (activeOffsetMin >= slot.endOffsetMin) {
                status = 'done';
              } else if (activeOffsetMin >= slot.startOffsetMin) {
                status = 'live';
              }
            }
            const minsLeft =
              status === 'live'
                ? Math.max(1, Math.ceil(slot.endOffsetMin - activeOffsetMin))
                : 0;
            const picksCount = slot.matchingPicks?.length || 0;
            const showClass = slot.isShow ? 'timeline-slot--show' : '';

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

  container.querySelector('#jump-to-now-btn')?.addEventListener('click', () => {
    const line = container.querySelector('#timeline-now-line');
    line?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  container.querySelectorAll('[data-slot-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.slotId);
      const slot = slots.find((s) => s.id === id);
      if (slot) openSlotPicksModal(slot);
    });
  });
}

export function stopTimetableClock() {
  if (tickInterval) {
    clearInterval(tickInterval);
    tickInterval = null;
  }
  activeContainer = null;
}

export function updateTimetableView() {
  if (
    activeContainer &&
    store.state.activeTab === 'timetable' &&
    store.state.timetable
  ) {
    drawTimetable(activeContainer, store.state.timetable);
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
    }
  } catch (err) {
    if (!store.state.timetable && activeContainer === container) {
      container.innerHTML = `<div class="form-error">${escapeHtml(err.message || 'Could not load timetable')}</div>`;
    }
  }

  tickInterval = setInterval(() => {
    if (
      activeContainer === container &&
      store.state.activeTab === 'timetable' &&
      store.state.timetable
    ) {
      drawTimetable(container, store.state.timetable);
    }
  }, 15000);
}
