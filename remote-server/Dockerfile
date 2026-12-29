# syntax=docker/dockerfile:1.7
# Build context MUST be the repository root (compose.yaml sets `context: ..`)
# because tsconfig.json compiles the shared tunnel protocol from src/remote.
FROM node:24-alpine AS build
WORKDIR /build

RUN npm install --global pnpm@10.28.0

# Server dependencies only: ws + zod (+ TypeScript for the build), without root plugin deps.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY remote-server/package.json ./remote-server/package.json
RUN pnpm --config.inject-workspace-packages=true --filter dsh-remote-server deploy --frozen-lockfile --ignore-scripts /build/remote-server-deps && \
    mv /build/remote-server-deps/node_modules /build/remote-server/node_modules && \
    rm -rf /build/remote-server-deps && \
    pnpm --config.inject-workspace-packages=true --filter dsh-remote-server --prod deploy --frozen-lockfile --ignore-scripts /prod

# Shared protocol sources and the server itself (dist is rebuilt).
COPY src/remote ./src/remote
COPY remote-server/tsconfig.json ./remote-server/tsconfig.json
COPY remote-server/src ./remote-server/src
COPY remote-server/web ./remote-server/web
RUN cd remote-server && ./node_modules/.bin/tsc -p tsconfig.json && \
    node -e "const fs=require('node:fs'); const root=JSON.parse(fs.readFileSync('/build/package.json','utf8')); const srv=JSON.parse(fs.readFileSync('/prod/package.json','utf8')); srv.version=root.version; fs.writeFileSync('/prod/package.json', JSON.stringify(srv,null,2)+'\n')"

FROM node:24-alpine AS runtime
ENV NODE_ENV=production \
    PORT=8787 \
    BIND_HOST=0.0.0.0 \
    DATA_DIR=/data
WORKDIR /app
RUN mkdir -p /data && chown node:node /data

COPY --from=build /build/remote-server/dist ./dist
COPY --from=build /prod/node_modules ./node_modules
COPY --from=build /build/remote-server/web ./web
COPY assets/logo.png assets/apple-touch-icon.png assets/notification-badge.png ./assets/
COPY --from=build /prod/package.json ./package.json

USER node
VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/remote-server/src/main.js"]
