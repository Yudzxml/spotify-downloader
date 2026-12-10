FROM node:20-alpine

RUN apk add --no-cache yt-dlp ffmpeg

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY . .

ENV PORT=3000 \
    SD_FILES_DIR=/app/downloads \
    SD_FILES_TTL_MIN=60

EXPOSE 3000

CMD ["node", "server.js"]
