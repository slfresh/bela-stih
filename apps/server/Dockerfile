# The Bela game server, containerised.
#
# Build context is the REPO ROOT (the server consumes the workspace packages
# as raw TypeScript, run through tsx — the same way it runs in development,
# so there is no separate compile step to drift):
#
#   docker build -f apps/server/Dockerfile -t bela-server .
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

# Manifests first, so dependency layers cache across source-only changes.
COPY package.json package-lock.json tsconfig.json ./
# One line per package the server needs (apps/mobile/test/server-packaging.test.ts checks them).
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/engine/package.json packages/engine/
COPY packages/bots/package.json packages/bots/
COPY packages/table/package.json packages/table/
COPY packages/game-core/package.json packages/game-core/
COPY packages/cards/package.json packages/cards/
COPY packages/games/bela/package.json packages/games/bela/
COPY packages/games/osmice/package.json packages/games/osmice/
COPY packages/games/baccarat/package.json packages/games/baccarat/
COPY packages/games/blackjack/package.json packages/games/blackjack/
COPY packages/games/holdem/package.json packages/games/holdem/
COPY apps/server/package.json apps/server/

# `install` rather than `ci`: only the server's slice of the workspace tree is
# present, and install reconciles that subset against the lock instead of
# refusing. Versions still come from package-lock.json.
RUN npm install --omit=dev --no-audit --no-fund

# Sources. Raw TS on purpose — tsx runs it directly.
COPY packages/shared-types packages/shared-types
COPY packages/engine packages/engine
COPY packages/bots packages/bots
COPY packages/table packages/table
COPY packages/game-core packages/game-core
COPY packages/cards packages/cards
COPY packages/games packages/games
COPY apps/server apps/server

# Which commit this image is: /health reports it, and the image is tagged by
# it (deploy-server.sh), so a rollback is `BELA_TAG=<sha> docker compose up`.
# Last on purpose: a new commit must not invalidate the npm install above.
ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA

EXPOSE 2567
USER node
CMD ["npx", "tsx", "apps/server/src/index.ts"]
