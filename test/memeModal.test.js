import assert from 'node:assert/strict';
import test from 'node:test';
import { closeMemeModal, showMemeModal } from '../public/js/components/memeModal.js';
import { store } from '../public/js/state.js';

function setupMockDocument() {
  const root = {
    innerHTML: '',
    listeners: {},
    querySelector(selector) {
      if (selector === '#meme-confetti-canvas') return null;
      if (selector === '#meme-img') {
        return {
          addEventListener() {},
        };
      }
      if (selector === '#meme-dismiss-btn' || selector === '#meme-backdrop') {
        return {
          addEventListener() {},
        };
      }
      return null;
    },
  };

  const prevDocument = globalThis.document;
  globalThis.document = {
    getElementById(id) {
      return id === 'meme-modal-root' ? root : null;
    },
    addEventListener() {},
    removeEventListener() {},
  };

  return {
    root,
    restore() {
      closeMemeModal();
      globalThis.document = prevDocument;
      store.reset();
    },
  };
}

test('showMemeModal uses forced memeUrl when provided', (t) => {
  const env = setupMockDocument();
  t.after(() => env.restore());

  store.setState({
    memes: ['/memes/1.gif', '/memes/2.gif'],
  });

  showMemeModal({
    artist: 'THUNDERDOME',
    title: 'Meme Test: 2.gif',
    points: 100,
    pickedByCount: 1,
    memeUrl: '/memes/2.gif',
  });

  assert.match(env.root.innerHTML, /src="\/memes\/2\.gif"/);
  assert.match(env.root.innerHTML, /THUNDERDOME — Meme Test: 2\.gif/);
  assert.match(env.root.innerHTML, /\+100 PTS · SOLO PICK!/);
});

test('showMemeModal picks from store.state.memes when memeUrl is omitted', (t) => {
  const env = setupMockDocument();
  t.after(() => env.restore());

  store.setState({
    memes: ['/memes/only.webp'],
  });

  showMemeModal({
    artist: 'DJ Promo',
    title: 'Test Track',
    points: 50,
    pickedByCount: 2,
  });

  assert.match(env.root.innerHTML, /src="\/memes\/only\.webp"/);
  assert.match(env.root.innerHTML, /\+50 PTS/);
  assert.doesNotMatch(env.root.innerHTML, /SOLO PICK!/);
});

test('showMemeModal renders fallback markup when no memes are available', (t) => {
  const env = setupMockDocument();
  t.after(() => env.restore());

  store.setState({ memes: [] });

  showMemeModal({
    artist: 'THUNDERDOME',
    title: 'Empty Test',
    points: 100,
    pickedByCount: 1,
  });

  assert.match(env.root.innerHTML, /class="meme-fallback"/);
  assert.match(env.root.innerHTML, /ZERO MERCY/);
});
