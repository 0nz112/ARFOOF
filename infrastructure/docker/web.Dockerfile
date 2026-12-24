# docker build --build-arg APP=admin  (or dashboard, pos, storefront)
FROM node:22-bookworm-slim AS build
ARG APP
RUN corepack enable
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages packages
COPY apps/$APP apps/$APP
RUN pnpm install --frozen-lockfile --filter "@platform/$APP..." && pnpm --filter "@platform/$APP" build

FROM node:22-bookworm-slim
ARG APP
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 APP=$APP
WORKDIR /app
# Arabic letters for the app icons that shops install.
RUN apt-get update && apt-get install -y --no-install-recommends fontconfig fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /repo/apps/$APP/.next/standalone ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=4s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+(process.env.APP==='storefront'?'/preview/simple-shop':'/login')).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["sh", "-c", "exec node apps/$APP/server.js"]
