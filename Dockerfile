# Stage 1: Compile native SQLite addon (x86_64 & ARM64 compatible)
FROM node:22-alpine AS builder
WORKDIR /app

RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

# Stage 2: Minimal runtime image
FROM node:22-alpine AS runtime
WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY public ./public
COPY memes /app/starter-memes

RUN mkdir -p /app/data /app/memes

ENV NODE_ENV=production \
    PORT=9134 \
    DATA_DIR=/app/data \
    MEMES_DIR=/app/memes \
    STARTER_MEMES_DIR=/app/starter-memes

EXPOSE 9134

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:9134/api/health || exit 1

CMD ["node", "src/server.js"]
