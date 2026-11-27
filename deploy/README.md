# Backend deployment

One Linux host runs everything in Docker:

```
internet :80/:443 ──> sautuk-proxy (Caddy, HTTPS, 172.30.0.2 on network sautuk-edge)
                         └──> sautuk-api-<revision> (alias "sautuk-api", port 3000, not public)
```

- Caddy gets and renews TLS certificates automatically. It is the only container with public ports.
- Caddy replaces any `X-Forwarded-For` header sent by clients with the real client address. The API
  trusts that header only from `172.30.0.2` (`TRUST_PROXY`, set by the deploy script), so
  rate limits count each reader separately and cannot be bypassed by spoofing the header.
- Each release starts outside the proxy's pool, joins it only after `/health/ready` passes,
  and then the previous release is stopped gracefully. A failed release never receives traffic.

## One-time server setup

1. Install Docker, git and `flock` (util-linux). Allow inbound TCP 22, 80, 443 (and UDP 443 for HTTP/3) only.
2. Point a DNS `A` record for the API hostname (for example `api.sautuk.com`) at the server.
3. Clone the repository to `~/sautuk` and create `~/sautuk/backend/.env` from `backend/.env.example`.
   Set at least `API_DOMAIN`, `DATABASE_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `ADMIN_EMAIL`,
   `ADMIN_PASSWORD`, `FRONTEND_URL` and the `AWS_*` media settings. Do not set `TRUST_PROXY`; the
   script supplies it.
4. Add the GitHub secrets `EC2_HOST`, `EC2_USERNAME` and `EC2_SSH_KEY`. Every push to `main` then deploys.
   To deploy by hand: `cd ~/sautuk && bash .github/scripts/deploy-backend.sh "$(git rev-parse HEAD)"`.
5. On Netlify, set `VITE_API_URL` to `https://<API_DOMAIN>`.

Run the database somewhere persistent (a managed PostgreSQL service or its own volume), not inside an API container.
