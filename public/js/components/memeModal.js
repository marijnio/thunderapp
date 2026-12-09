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

  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const reducedMotion = Boolean(
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );

  let width = window.innerWidth;
  let height = window.innerHeight;
  let stopped = false;
  let rafId = null;
  let secondBurstTimer = null;
  let secondBurstFired = reducedMotion;

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    width = rect.width || window.innerWidth;
    height = rect.height || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  resize();
  window.addEventListener('resize', resize);

  const particles = [];
  const scale = Math.max(0.65, Math.min(1.15, Math.min(width, height) / 720));
  const spinFactor = reducedMotion ? 0.5 : 1;

  const spawnBurst = (originX, originY, count, angleMinDeg, angleMaxDeg, speedMin, speedMax) => {
    for (let i = 0; i < count; i += 1) {
      const angle = (randomRange(angleMinDeg, angleMaxDeg) * Math.PI) / 180;
      const speed = randomRange(speedMin, speedMax) * scale;
      const roll = Math.random();
      const shape = roll < 0.65 ? 'rect' : roll < 0.85 ? 'square' : 'circle';

      let pWidth;
      let pHeight;
      if (shape === 'rect') {
        pWidth = randomRange(10, 18);
        pHeight = randomRange(6, 10);
      } else if (shape === 'square') {
        pWidth = randomRange(8, 12);
        pHeight = pWidth;
      } else {
        const radius = randomRange(4, 6);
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
        rotationSpeed: randomRange(-8, 8) * spinFactor,
        flip: randomRange(0, Math.PI * 2),
        flipSpeed: randomRange(6, 13) * spinFactor,
        flutterPhase: randomRange(0, Math.PI * 2),
        flutterFreq: randomRange(3, 7) * spinFactor,
        flutterAmp: randomRange(18, 45) * spinFactor,
        gravity: randomRange(560, 760),
        age: 0,
        life: randomRange(2.6, 4.0),
      });
    }
  };

  if (reducedMotion) {
    // Calm single-wave celebration (55 particles total)
    spawnBurst(width * 0.14, height * 0.72, 15, -80, -40, 420, 760);
    spawnBurst(width * 0.86, height * 0.72, 15, -140, -100, 420, 760);
    spawnBurst(width * 0.5, height * 0.36, 25, -165, -15, 220, 540);
  } else {
    // Immediate multi-origin celebratory burst
    spawnBurst(width * 0.06, height * 0.78, 45, -80, -40, 620, 1080);
    spawnBurst(width * 0.94, height * 0.78, 45, -140, -100, 620, 1080);
    spawnBurst(width * 0.5, height * 0.36, 50, -170, -10, 260, 720);

    // Secondary encore shower
    secondBurstTimer = window.setTimeout(() => {
      if (stopped) return;
      secondBurstFired = true;
      spawnBurst(width * 0.2, height * 0.15, 25, -30, 70, 160, 420);
      spawnBurst(width * 0.8, height * 0.15, 25, 110, 210, 160, 420);
    }, 340);
  }

  let lastTime = null;

  const tick = (now) => {
    if (stopped) return;
    const dt =
      lastTime === null
        ? 1 / 60
        : Math.max(0, Math.min((now - lastTime) / 1000, 0.05));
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

export function showMemeModal({
  artist,
  title,
  points = 100,
  pickedByCount = 1,
  memeUrl: forcedMemeUrl = null,
}) {
  closeMemeModal();
  const root = document.getElementById('meme-modal-root');
  if (!root) return;

  const memeUrl = forcedMemeUrl || pickRandomMeme(store.state.memes);
  if (forcedMemeUrl) {
    lastMemeUrl = forcedMemeUrl;
  }
  const pts = Math.max(1, Math.round(Number(points) || 100));
  const count = Math.max(1, Math.round(Number(pickedByCount) || 1));
  const kickerText = `+${pts} ${pts === 1 ? 'PT' : 'PTS'}${count <= 1 ? ' · SOLO PICK!' : ''}`;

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
      <div class="meme-kicker">${escapeHtml(kickerText)}</div>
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
