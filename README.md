# THUNDERAPP

Self-hosted hardcore rave track-prediction bingo built for Thunderdome — designed to run smoothly on a **Synology NAS** over port **9134** and withstand terrible venue cell reception.

---

## Features

- **Pre-Event Draft & Split-Pot Uniqueness (`X / 10`)**: Each player picks up to 10 tracks by default (configurable in the Admin panel) via Spotify links, with optional expected set predictions. Every track is a **100-point pot** split evenly among everyone who picked it (`round(100 / picks)` → `100 PTS` solo, `50` if shared by 2, `33` by 3, etc.). Adding a Spotify link shows a live uniqueness warning so players are motivated to dig up deep cuts instead of piling onto obvious anthems.
- **Game Mode**: Oversized thumb-friendly cards showing each track's point payout and overlap — tap any track when you hear it played live and confirm via the Yes/No dialog, followed by a **5-second Undo Toast** (server sync waits 5s so accidental taps never spam friends). Taps queue safely in `localStorage` and auto-sync when signal returns.
- **Meme Popup Engine**: Marking a track as `PLAYED!` pops up a full-screen celebratory meme randomly pulled from `/app/memes` showing the exact points earned (with a special `SOLO PICK!` callout). Starter rave graphics are bundled and seeded once; drop your own `.jpg`, `.png`, `.gif`, `.webp`, or `.avif` files into the mounted folder anytime via Synology File Station.
- **Live Leaderboard & 12s Polling**: Lightweight 12-second polling syncs point totals across the group and triggers a subtle live banner (`🔥 [Username] SCORED +[N] PTS!`). Tap any friend on the leaderboard to inspect their tracks and point breakdown.
- **Friday Timetable — ORDER**: Proportional vertical `20:00 — 07:00` schedule with a moving **`NOW`** laser line, `DONE` / `LIVE` / `UPCOMING` badges, changeover gaps, user-selected set predictions per lineup slot (including cross-artist predictions and `???`), and universal admin party time override for testing.
- **Set Ratings (1–10 Stars)**: Once a set finishes on the timetable, crew members can rate it `1–10` stars directly from the Lineup's **Set Ratings** tab or any finished set modal, view live crew averages and individual scores, sort by top-rated or lineup order, and update or clear their rating anytime.
- **Floorplan Map Viewer & Crew Pins**: Pinch-and-zoom venue floorplan viewer with hold-to-place location markers showing each friend's custom uploaded avatar (stored in `/app/data/avatars`).
- **Admin Tab**: Create/delete player accounts, reset passwords, lock/unlock track editing when the doors open, toggle live scoring mode, configure the per-player track limit, set the event Friday date/timezone, and undo/override any player's `PLAYED` confirmations.

---

## Synology NAS Deployment (Container Manager + GHCR)

Thunderapp publishes multi-arch (`linux/amd64` & `linux/arm64`) Docker images to GitHub Container Registry via GitHub Actions:
`ghcr.io/marijnio/thunderapp:latest`

1. **Create a folder on your NAS** (e.g., `/volume1/docker/thunderapp`) with two subfolders:
   - `/volume1/docker/thunderapp/data` (SQLite database + optional `users.json`)
   - `/volume1/docker/thunderapp/memes` (drop your custom rave memes/GIFs here in File Station!)
2. **Create a Container Manager Project** (or upload `docker-compose.yml` + `.env`):
   ```yaml
   services:
     thunderapp:
       image: ghcr.io/marijnio/thunderapp:latest
       container_name: thunderapp
       restart: unless-stopped
       ports:
         - "9134:9134"
       volumes:
         - ./data:/app/data
         - ./memes:/app/memes
       environment:
         PORT: 9134
         NODE_ENV: production
         DATA_DIR: /app/data
         MEMES_DIR: /app/memes
         TZ: Europe/Amsterdam
         EVENT_DATE: 2026-12-11
         EVENT_TIMEZONE: Europe/Amsterdam
         ADMIN_USERNAME: admin
         ADMIN_PASSWORD: change-this-password
         COOKIE_SECURE: auto
   ```
3. **Start the container**:
   ```bash
   docker compose pull && docker compose up -d
   ```
   *(If building locally from source instead of pulling from GHCR, run `docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`.)*
4. **Cloudflare Tunnel (`https://thunderapp.marijn.site`)**:
   - Point your Cloudflare Tunnel public hostname `thunderapp.marijn.site` to `http://<synology-lan-ip>:9134` (or `http://thunderapp:9134` if `cloudflared` shares the Docker network).
   - `COOKIE_SECURE=auto` inspects `X-Forwarded-Proto: https` from Cloudflare so login cookies automatically get `Secure; HttpOnly; SameSite=Lax` over `https://thunderapp.marijn.site` while still working on `http://<synology-lan-ip>:9134` on your home LAN.
   - All `/api/*` endpoints emit `Cache-Control: no-store` so Cloudflare never caches live polling or authentication responses.

### Optional: Seeding All 6 Friends via `users.json`

Before first boot (or anytime before adding them in the Admin tab), place a `users.json` file inside your mounted `/data` folder (`./data/users.json`):

```json
[
  { "username": "Admin", "password": "super-secret-admin-pw", "role": "admin" },
  { "username": "Sander", "password": "gabber-password-1", "role": "player" },
  { "username": "Lotte", "password": "gabber-password-2", "role": "player" },
  { "username": "Bram", "password": "gabber-password-3", "role": "player" },
  { "username": "Timo", "password": "gabber-password-4", "role": "player" },
  { "username": "Nina", "password": "gabber-password-5", "role": "player" }
]
```

Existing users already in SQLite are never overwritten on restart.

---

## Local Development & Tests

```bash
npm install
npm test
npm run dev
```

The server listens on `http://localhost:9134`.
