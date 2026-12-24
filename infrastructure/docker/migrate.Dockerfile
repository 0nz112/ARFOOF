# Runs once per release, before the API starts. The only image that ever receives DATABASE_ADMIN_URL.
FROM node:22-bookworm-slim
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages packages
RUN pnpm install --frozen-lockfile
USER node
CMD ["sh", "-c", "node_modules/.bin/tsx packages/database/src/cli.ts bootstrap && node_modules/.bin/tsx packages/database/src/cli.ts migrate"]
