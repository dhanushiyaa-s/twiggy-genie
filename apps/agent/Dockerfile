FROM node:22-alpine
WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
COPY packages/shared-types/package.json ./packages/shared-types/
COPY packages/validation/package.json ./packages/validation/
COPY apps/agent/package.json ./apps/agent/

RUN npm install --no-audit --no-fund

COPY packages/shared-types ./packages/shared-types
COPY packages/validation ./packages/validation
COPY apps/agent ./apps/agent

ENV NODE_ENV=production
ENV AGENT_PORT=4200
EXPOSE 4200

HEALTHCHECK --interval=10s --timeout=5s --retries=5 --start-period=10s \
  CMD wget -qO- http://127.0.0.1:4200/health >/dev/null 2>&1 || exit 1

CMD ["npx", "tsx", "apps/agent/src/server.ts"]
