# TAXFLOW AI — web application (UI + BFF)
FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @taxflow/web --include-workspace-root

COPY apps/web apps/web
RUN npm run build --workspace @taxflow/web

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

RUN useradd --system --uid 10001 --create-home taxflow

COPY --from=build /app/node_modules node_modules
COPY --from=build /app/apps/web/package.json apps/web/package.json
COPY --from=build /app/apps/web/.next apps/web/.next
COPY --from=build /app/apps/web/next.config.mjs apps/web/next.config.mjs
COPY --from=build /app/apps/web/public apps/web/public

USER taxflow
WORKDIR /app/apps/web

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Hosts such as Render, Fly and Cloud Run inject PORT; 3000 is the local default.
CMD ["sh", "-c", "npx next start -H 0.0.0.0 -p ${PORT:-3000}"]
