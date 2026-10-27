FROM node:22.14.0-alpine3.21@sha256:9bef0ef1e268f60627da9ba7d7605e8831d5b56ad07487d24d1aa386336d1944

WORKDIR /workspace
ENV NODE_COMPILE_CACHE=/opt/node-compile-cache

COPY fixture/package.json fixture/vite.config.js ./
COPY fixture/resources ./resources
COPY fixture/probe.mjs ./probe.mjs

RUN npm install --no-audit --no-fund \
  && test "$(find /opt/node-compile-cache -type f | wc -l)" -gt 0 \
  && test ! -d public/build

ENTRYPOINT ["node", "/workspace/probe.mjs"]
