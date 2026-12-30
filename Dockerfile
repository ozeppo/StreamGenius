FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund
COPY . .
# After the build only the server's own packages are needed.
RUN npm run build && rm -rf node_modules && npm ci --omit=dev --workspace server --no-audit --no-fund \
  && rm -rf node_modules/onnxruntime-node/bin/napi-*/darwin node_modules/onnxruntime-node/bin/napi-*/win32 node_modules/onnxruntime-web

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libchromaprint-tools ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data MUSIC_DIR=/music PORT=8420
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server/package.json ./server/
COPY --from=build /app/server/src ./server/src
COPY --from=build /app/server/migrations ./server/migrations
COPY --from=build /app/web/dist ./web/dist
RUN mkdir -p /data /music && chown node:node /data
# What this copy was built from, so the app can tell when there is something newer. Last, so it does not undo the cache.
ARG SG_COMMIT="" SG_REPO="" SG_BRANCH=""
RUN printf '{"commit":"%s","repo":"%s","branch":"%s"}\n' "$SG_COMMIT" "$SG_REPO" "$SG_BRANCH" > build.json
USER node
VOLUME /data
EXPOSE 8420
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server/src/main.ts"]
