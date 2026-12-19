FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY index.html tsconfig.json vite.config.ts ./
COPY public public
COPY src src
RUN npm run build

FROM nginx:1.30-alpine AS server
RUN apk add --no-cache openssl
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=755 tls.envsh /docker-entrypoint.d/40-tls.envsh
EXPOSE 443

FROM server AS production
COPY --from=build /app/dist/ /usr/share/nginx/html/
