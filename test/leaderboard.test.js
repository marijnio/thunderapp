import assert from 'node:assert/strict';
import test from 'node:test';
import { renderLeaderboard } from '../public/js/components/leaderboard.js';
import { store } from '../public/js/state.js';

function createMockContainer() {
  return {
    innerHTML: '',
    querySelectorAll() {
      return [];
    },
  };
}

test('renderLeaderboard renders SCORE micro-label, PTS row values, leader-relative bars, and current user highlight', (t) => {
  t.after(() => store.reset());

  store.setState({
    user: { id: 1, username: 'marijn', displayName: 'Marijn' },
    maxTracks: 15,
    isOffline: false,
    leaderboard: [
      {
        id: 1,
        rank: 1,
        username: 'marijn',
        displayName: 'Marijn',
        score: 250,
        playedCount: 3,
        potentialScore: 650,
        totalTracks: 7,
        maxTracks: 15,
        avatarUrl: '',
      },
      {
        id: 2,
        rank: 2,
        username: 'sander',
        displayName: 'Sander',
        score: 125,
        playedCount: 2,
        potentialScore: 500,
        totalTracks: 6,
        maxTracks: 15,
        avatarUrl: '',
      },
      {
        id: 3,
        rank: 3,
        username: 'jeroen',
        displayName: 'Jeroen',
        score: 0,
        playedCount: 0,
        potentialScore: 300,
        totalTracks: 4,
        maxTracks: 15,
        avatarUrl: '',
      },
    ],
  });

  const container = createMockContainer();
  renderLeaderboard(container);

  assert.match(
    container.innerHTML,
    /100 PTS split per track · Tap any player to inspect their 15 tracks/
  );
  assert.match(
    container.innerHTML,
    /<div class="leader-score-block">\s*<span class="leader-score-label">SCORE<\/span>\s*<span class="leader-score">250 PTS<\/span>\s*<\/div>/
  );
  assert.match(
    container.innerHTML,
    /<div class="leader-score-block">\s*<span class="leader-score-label">SCORE<\/span>\s*<span class="leader-score">125 PTS<\/span>\s*<\/div>/
  );
  assert.match(
    container.innerHTML,
    /<div class="leader-score-block">\s*<span class="leader-score-label">SCORE<\/span>\s*<span class="leader-score">0 PTS<\/span>\s*<\/div>/
  );
  assert.match(container.innerHTML, /3\/7 heard · Max 650 pts/);
  assert.match(container.innerHTML, /2\/6 heard · Max 500 pts/);
  assert.match(container.innerHTML, /4\/15 picked · Max 300 pts/);
  assert.match(container.innerHTML, /class="leader-rank leader-rank--top">\s*#1/);
  assert.match(container.innerHTML, /class="leader-rank ">\s*#2/);
  assert.match(container.innerHTML, /leader-row leader-row--me/);
  assert.match(container.innerHTML, />YOU</);
  assert.match(container.innerHTML, /style="width:100%"/);
  assert.match(container.innerHTML, /style="width:50%"/);
  assert.match(container.innerHTML, /style="width:0%"/);
});

test('renderLeaderboard omits POLLING 12S and hides OFFLINE badge when online', (t) => {
  t.after(() => store.reset());

  store.setState({
    user: { id: 1, username: 'marijn' },
    maxTracks: 15,
    isOffline: false,
    leaderboard: [
      {
        id: 1,
        rank: 1,
        username: 'marijn',
        score: 0,
        totalTracks: 5,
        maxTracks: 15,
      },
    ],
  });

  const container = createMockContainer();
  renderLeaderboard(container);

  assert.doesNotMatch(container.innerHTML, /POLLING/i);
  assert.doesNotMatch(container.innerHTML, /OFFLINE/);
  assert.doesNotMatch(container.innerHTML, /leader-rank--top/);
});

test('renderLeaderboard shows OFFLINE badge when disconnected', (t) => {
  t.after(() => store.reset());

  store.setState({
    user: { id: 1, username: 'marijn' },
    maxTracks: 15,
    isOffline: true,
    leaderboard: [],
  });

  const container = createMockContainer();
  renderLeaderboard(container);

  assert.match(
    container.innerHTML,
    /<span class="badge badge-danger leaderboard-status-badge">OFFLINE<\/span>/
  );
  assert.doesNotMatch(container.innerHTML, /POLLING/i);
});

test('renderLeaderboard renders NO PLAYERS FOUND empty state when leaderboard is empty', (t) => {
  t.after(() => store.reset());

  store.setState({
    user: { id: 1, username: 'marijn' },
    maxTracks: 15,
    isOffline: false,
    leaderboard: [],
  });

  const container = createMockContainer();
  renderLeaderboard(container);

  assert.match(container.innerHTML, /NO PLAYERS FOUND/);
});
