import { store } from '../state.js';
import { escapeHtml } from '../utils.js';

const CONFETTI_COLORS = [
  '#f5e600',
  '#fff233',
  '#ffffff',
  '#ff2233',
  '#ffb800',
  '#00f0ff',
  '#ff3ea5',
];

let lastMemeUrl = null;
let keyHandler = null;
let confettiCleanup = null;

function randomRange(min, max) {
  return min + Math.random() * (max - min);
}

function startMemeConfetti(canvas) {
  if (!canvas || typeof window === 'undefined') return () => {};
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return () => {};
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  let width = window.innerWidth;
  let height = window.innerHeight;
  let stopped = false;
  let rafId = null;
  let secondBurstTimer = null;
  let secondBurstFired = false;

  const resize = () => {
    width = window.innerWidth;
    height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  resize();
  window.addEventListener('resize', resize);

  const particles = [];

  const spawnBurst = (originX, originY, count, angleMinDeg, angleMaxDeg, speedMin, speedMax) => {
    for (let i = 0; i < count; i += 1) {
      const angle = (randomRange(angleMinDeg, angleMaxDeg) * Math.PI) / 180;
      const speed = randomRange(speedMin, speedMax);
      const roll = Math.random();
      const shape = roll < 0.65 ? 'rect' : roll < 0.85 ? 'square' : 'circle';

      let pWidth;
      let pHeight;
      if (shape === 'rect') {
        pWidth = randomRange(7, 12);
        pHeight = randomRange(4, 7);
      } else if (shape === 'square') {
        pWidth = randomRange(6, 9);
        pHeight = pWidth;
      } else {
        const radius = randomRange(3, 5);
        pWidth = radius;
        pHeight = radius;
      }

      particles.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        shape,
        width: pWidth,
        height: pHeight,
        color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
        rotation: randomRange(0, Math.PI * 2),
        rotationSpeed: randomRange(-8, 8),
        flip: randomRange(0, Math.PI * 2),
        flipSpeed: randomRange(6, 13),
        flutterPhase: randomRange(0, Math.PI * 2),
        flutterFreq: randomRange(3, 7),
        flutterAmp: randomRange(18, 45),
        gravity: randomRange(560, 760),
        age: 0,
        life: randomRange(2.6, 4.0),
      });
    }
  };

  // Immediate multi-origin celebratory burst
  spawnBurst(width * 0.08, height * 0.72, 36, -82, -38, 520, 980);
  spawnBurst(width * 0.92, height * 0.72, 36, -142, -98, 520, 980);
  spawnBurst(width * 0.5, height * 0.36, 34, -165, -15, 260, 680);

  // Secondary encore burst
  secondBurstTimer = window.setTimeout(() => {
    if (stopped) return;
    secondBurstFired = true;
    spawnBurst(width * 0.18, height * 0.48, 22, -85, -30, 380, 760);
    spawnBurst(width * 0.82, height * 0.48, 22, -150, -95, 380, 760);
  }, 320);

  let lastTime = performance.now();

  const tick = (now) => {
    if (stopped) return;
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    ctx.clearRect(0, 0, width, height);

    const drag = Math.pow(0.985, dt * 60);

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life || p.y > height + 40) {
        particles.splice(i, 1);
        continue;
      }

      p.vx *= drag;
      p.vy = p.vy * drag + p.gravity * dt;
      p.flutterPhase += p.flutterFreq * dt;
      p.x += (p.vx + Math.sin(p.flutterPhase) * p.flutterAmp) * dt;
      p.y += p.vy * dt;
      p.rotation += p.rotationSpeed * dt;
      p.flip += p.flipSpeed * dt;

      const lifeProgress = p.age / p.life;
      const alpha = lifeProgress > 0.72 ? Math.max(0, 1 - (lifeProgress - 0.72) / 0.28) : 1;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.scale(1, Math.cos(p.flip));
      ctx.fillStyle = p.color;

      if (p.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(0, 0, p.width, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.width / 2, -p.height / 2, p.width, p.height);
      }
      ctx.restore();
    }

    if (secondBurstFired && particles.length === 0) {
      stopped = true;
      ctx.clearRect(0, 0, width, height);
      window.removeEventListener('resize', resize);
      return;
    }

    rafId = window.requestAnimationFrame(tick);
  };

  rafId = window.requestAnimationFrame(tick);

  return () => {
    if (stopped) return;
    stopped = true;
    if (rafId !== null) window.cancelAnimationFrame(rafId);
    if (secondBurstTimer !== null) window.clearTimeout(secondBurstTimer);
    window.removeEventListener('resize', resize);
    ctx.clearRect(0, 0, width, height);
  };
}

function pickRandomMeme(memes) {
  if (!Array.isArray(memes) || memes.length === 0) return null;
  if (memes.length === 1) {
    lastMemeUrl = memes[0];
    return memes[0];
  }
  const pool = memes.filter((m) => m !== lastMemeUrl);
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  lastMemeUrl = chosen;
  return chosen;
}

export function closeMemeModal() {
  if (confettiCleanup) {
    confettiCleanup();
    confettiCleanup = null;
  }
  if (keyHandler) {
    document.removeEventListener('keydown', keyHandler);
    keyHandler = null;
  }
  const root = document.getElementById('meme-modal-root');
  if (root) root.innerHTML = '';
}

export function showMemeModal({ artist, title }) {
  closeMemeModal();
  const root = document.getElementById('meme-modal-root');
  if (!root) return;

  const memeUrl = pickRandomMeme(store.state.memes);

  const fallbackMarkup = `
    <div class="meme-fallback">
      <img src="/img/td-logo.png" alt="Thunderdome Wizard" style="width:110px;height:auto;" />
      <div class="font-display" style="font-size:28px;color:var(--yellow);">ZERO MERCY</div>
      <div style="font-size:13px;color:var(--muted);">Drop custom GIFs/images in /memes via Synology File Station</div>
    </div>
  `;

  root.innerHTML = `
    <div class="meme-overlay" id="meme-backdrop" role="dialog" aria-modal="true" aria-label="Track heard celebration">
      <canvas class="meme-confetti-canvas" id="meme-confetti-canvas" aria-hidden="true"></canvas>
      <div class="meme-kicker">+1 POINT</div>
      <div class="meme-frame" id="meme-frame">
        ${
          memeUrl
            ? `<img src="${escapeHtml(memeUrl)}" alt="Celebration meme" class="meme-img" id="meme-img" />`
            : fallbackMarkup
        }
      </div>
      <div class="meme-track-caption">
        ${escapeHtml(artist)} — ${escapeHtml(title)}
      </div>
      <button id="meme-dismiss-btn" type="button" class="btn btn-yellow" style="min-width:220px;">
        LET'S GO
      </button>
    </div>
  `;

  confettiCleanup = startMemeConfetti(root.querySelector('#meme-confetti-canvas'));

  const img = root.querySelector('#meme-img');
  if (img) {
    img.addEventListener('error', () => {
      const frame = root.querySelector('#meme-frame');
      if (frame) frame.innerHTML = fallbackMarkup;
    });
  }

  root.querySelector('#meme-dismiss-btn')?.addEventListener('click', closeMemeModal);
  root.querySelector('#meme-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'meme-backdrop') closeMemeModal();
  });

  keyHandler = (e) => {
    if (e.key === 'Escape') closeMemeModal();
  };
  document.addEventListener('keydown', keyHandler);
}
