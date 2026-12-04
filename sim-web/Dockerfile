# feed-mapper-sim-web: the simulator's web (and the app as a field user sees it,
# under /app/), static files served by nginx. /sim/v1 and /app/u/{user}/api/
# are answered by sim-server through the proxy in front (Caddy), not here.
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM nginx:alpine

COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
