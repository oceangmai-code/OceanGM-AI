FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/data

COPY package.json server.mjs ./
COPY src ./src
COPY public ./public

RUN apk add --no-cache ffmpeg su-exec && mkdir -p /data && chown -R node:node /app /data

COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 3000
VOLUME ["/data"]

# Starts as root only to take ownership of a mounted disk, then runs as node.
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server.mjs"]
