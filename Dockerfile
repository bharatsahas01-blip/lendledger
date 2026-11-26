FROM node:24-slim
WORKDIR /srv
COPY package.json *.js ./
RUN npm install --omit=dev
COPY static ./static
RUN mkdir /data && chown node /data
USER node
ENV HOST=0.0.0.0 COOKIE_SECURE=1
EXPOSE 8000
# Set DATABASE_URL to your Neon PostgreSQL connection string in Render.
CMD ["node","app.js"]
