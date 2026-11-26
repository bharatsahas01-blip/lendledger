# Hosting

`node app.js` runs the app. For the internet, always put it behind HTTPS.

## Option A: Linux server (VPS) with Docker and Caddy
1. Point your domain at the server. Copy this folder to it.
2. Run:

       docker build -t lendledger .
       docker run -d --name lendledger --restart unless-stopped \
         -p 127.0.0.1:8000:8000 -v lendledger-data:/data lendledger

3. Install Caddy; put this in /etc/caddy/Caddyfile, then `sudo systemctl reload caddy`:

       yourdomain.com {
           reverse_proxy 127.0.0.1:8000
       }

4. After accounts are created, re-run the container with `-e ALLOW_SIGNUP=0`.

## Option B: managed hosting
Any host that runs a Dockerfile works. It MUST have a persistent disk mounted at /data,
otherwise all records are lost on redeploy. Run a single instance (SQLite).

## Backups (daily)
    docker exec lendledger node manage.js backup /data/backup-$(date +%F).db
    docker cp lendledger:/data/backup-$(date +%F).db .
Keep copies off the server and test restoring one.

## Before taking paying customers
- HTTPS on, COOKIE_SECURE=1, sign-up closed or controlled
- Independent security review
- Privacy policy and terms (India: Digital Personal Data Protection Act)
- Customers hold whatever money-lending registration their state or RBI rules require
