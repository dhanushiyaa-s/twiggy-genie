FROM node:22-alpine
WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
COPY packages/shared-types/package.json ./packages/shared-types/
COPY packages/validation/package.json ./packages/validation/
COPY apps/mcp-server/package.json ./apps/mcp-server/

RUN npm install --no-audit --no-fund

COPY packages/shared-types ./packages/shared-types
COPY packages/validation ./packages/validation
COPY apps/mcp-server ./apps/mcp-server

ENV NODE_ENV=production
ENV MCP_PORT=4100
EXPOSE 4100

HEALTHCHECK --interval=10s --timeout=5s --retries=5 --start-period=10s \
  CMD wget -qO- http://127.0.0.1:4100/health >/dev/null 2>&1 || exit 1

CMD ["npx", "tsx", "apps/mcp-server/src/server.ts"]
