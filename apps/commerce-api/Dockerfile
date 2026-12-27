FROM node:22-alpine
WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
COPY packages/shared-types/package.json ./packages/shared-types/
COPY packages/validation/package.json ./packages/validation/
COPY packages/database/package.json ./packages/database/
COPY apps/commerce-api/package.json ./apps/commerce-api/

RUN npm install --no-audit --no-fund

COPY packages/shared-types ./packages/shared-types
COPY packages/validation ./packages/validation
COPY packages/database ./packages/database
COPY apps/commerce-api ./apps/commerce-api
COPY dataset/processed ./dataset/processed

RUN npx prisma generate --schema=packages/database/prisma/schema.prisma

ENV NODE_ENV=production
ENV PORT=4000
EXPOSE 4000

HEALTHCHECK --interval=10s --timeout=5s --retries=5 --start-period=20s \
  CMD wget -qO- http://127.0.0.1:4000/health >/dev/null 2>&1 || exit 1

CMD ["sh", "-c", "npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma && npx tsx packages/database/src/seed.ts && npx tsx apps/commerce-api/src/server.ts"]
