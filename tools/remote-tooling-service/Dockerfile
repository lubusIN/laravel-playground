FROM composer:2 AS composer

FROM php:8.3-cli-bookworm

ENV NODE_ENV=production

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl git unzip zip \
  && rm -rf /var/lib/apt/lists/*

# Install Node.js 20.x
RUN curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
  && apt-get update \
  && apt-get install -y --no-install-recommends nodejs \
  && rm -rf /var/lib/apt/lists/*

COPY --from=composer /usr/bin/composer /usr/bin/composer

WORKDIR /app
COPY package.json /app/package.json
RUN npm install --omit=dev
COPY server.mjs /app/server.mjs
COPY download-cache.mjs /app/download-cache.mjs

ENV PORT=8080
EXPOSE 8080

CMD ["node", "server.mjs"]
