FROM node:24-slim
WORKDIR /srv
COPY package.json *.js ./
COPY static ./static
RUN mkdir /data && chown node /data
USER node
ENV HOST=0.0.0.0 DB_PATH=/data/lendledger.db COOKIE_SECURE=1
EXPOSE 8000
# Run a single instance: SQLite database and in-memory login rate limit.
CMD ["node","app.js"]
