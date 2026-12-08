# feed-mapper-sim-web: the simulator's web (and the app as a field user sees it,
# under /app/), static files served by nginx. /sim/v1 and /app/u/{user}/api/
# are answered by sim-server through the proxy in front (Caddy), not here.
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
# VERSION and REVISION (the short commit): shown small in the sidebar (src/version.ts).
ARG VERSION=""
ARG REVISION=""
RUN VITE_APP_VERSION="$VERSION" VITE_APP_REVISION="$REVISION" npm run build

FROM nginx:alpine

ARG VERSION=""
ARG REVISION=""
LABEL org.opencontainers.image.title="feed-mapper-sim-web" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.revision="$REVISION" \
      org.opencontainers.image.source="https://github.com/PodcoInc/feed-mapper-sim"

COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
