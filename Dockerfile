FROM node:22-bookworm-slim AS build
# better-sqlite3 compiles from source when no prebuilt binary matches.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
# The commit this image was built from, when it was built (UTC, to the minute), and the
# GitHub repository to ask whether a newer version exists.
ARG VERSION=dev
ARG BUILT=""
ARG REPO=""
ENV NODE_ENV=production POURFOLIO_DATA=/data PORT=8080 POURFOLIO_VERSION=$VERSION POURFOLIO_BUILT=$BUILT POURFOLIO_REPO=$REPO
# Lets a Watchtower container that only updates labelled containers pick this one up.
LABEL com.centurylinklabs.watchtower.enable="true"
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
VOLUME /data
EXPOSE 8080 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["node", "dist/server/healthcheck.js"]
CMD ["node", "dist/server/index.js"]
