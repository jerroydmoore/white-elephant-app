FROM node:24-trixie-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY src ./src
COPY public ./public

# The saved game. Mount a volume here to keep it.
RUN install -d -o node -g node /data
ENV DATA_FILE=/data/game.json PORT=3000
VOLUME /data

USER node
EXPOSE 3000
CMD ["node", "src/index.js"]
