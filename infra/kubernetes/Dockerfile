FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* && npm install --global npm@11.19.1
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund
COPY apps apps
COPY packages packages
COPY scripts/media.sh scripts/
COPY tests/health.mjs tests/
RUN npm run build && npm run media && chown -R node:node .local \
    && npm prune --omit=dev --no-audit --no-fund
USER node
CMD ["node", "dist/apps/api/main.js"]
