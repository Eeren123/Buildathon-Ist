# Backend API + worker in one container (they share local storage for reports and media).
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-dejavu-core ca-certificates openssl \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build
ENV NODE_ENV=production \
    CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium \
    LOCAL_STORAGE_DIR=/app/storage
EXPOSE 3000
# Apply migrations, start the worker in the background and the API in the foreground.
CMD ["sh", "-c", "npx prisma migrate deploy && (node dist/src/worker.js &) && node dist/src/server.js"]
