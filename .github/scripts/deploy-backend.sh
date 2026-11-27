#!/usr/bin/env bash
# Zero-downtime release of the API behind the Caddy reverse proxy.
#
# Topology (single host):
#   internet :80/:443 -> sautuk-proxy (Caddy, fixed IP on sautuk-edge)
#                     -> sautuk-api-<rev> containers (alias "sautuk-api", no public ports)
# The API trusts forwarding headers only from the proxy's fixed address, so
# rate limiting keys on the real client IP and clients cannot spoof it.
set -Eeuo pipefail

revision="${1:?An exact verified Git revision is required}"
[[ "$revision" =~ ^[0-9a-f]{40}$ ]] || exit 2
[[ "$(git rev-parse HEAD)" == "$revision" ]] || exit 2
exec 9>"$HOME/.sautuk-deploy.lock"
flock -w 600 9

repo="$(pwd)"
network=sautuk-edge
network_subnet=172.30.0.0/24
proxy=sautuk-proxy
proxy_ip=172.30.0.2
proxy_image=caddy:2-alpine
upstream_alias=sautuk-api
cd backend

api_domain="$(sed -n 's/^API_DOMAIN=//p' .env | tail -n 1 | tr -d "\"' \r")"
if [[ -z "$api_domain" ]]; then
  echo 'Set API_DOMAIN (the public API hostname, e.g. api.example.com) in backend/.env' >&2
  exit 2
fi

image="sautuk-backend:$revision"
candidate="sautuk-api-${revision:0:12}"
promoted=false
cleanup() {
  if [[ "$promoted" != true ]]; then docker rm -f "$candidate" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

wait_ready() {
  local name="$1"
  for _ in $(seq 1 60); do
    local state
    state="$(docker inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$name")"
    [[ "$state" == 'running healthy' ]] && return 0
    [[ "$state" == exited* || "$state" == dead* ]] && break
    sleep 2
  done
  echo "Container $name did not become ready" >&2
  docker logs --tail 50 "$name" >&2 || true
  return 1
}

ensure_proxy() {
  docker network inspect "$network" >/dev/null 2>&1 ||
    docker network create --subnet "$network_subnet" "$network" >/dev/null
  # Containers from the previous port-80 deployment layout would block Caddy.
  docker rm -f sautuk-api sautuk-previous >/dev/null 2>&1 || true

  if docker inspect "$proxy" >/dev/null 2>&1 &&
    docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$proxy" | grep -qx "API_DOMAIN=$api_domain"; then
    if [[ "$(docker inspect --format '{{.State.Running}}' "$proxy")" == true ]]; then
      # Pick up Caddyfile changes from this revision without dropping connections.
      docker exec "$proxy" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
    else
      docker start "$proxy" >/dev/null
    fi
    return
  fi
  docker rm -f "$proxy" >/dev/null 2>&1 || true
  docker run -d --name "$proxy" --restart always \
    --network "$network" --ip "$proxy_ip" \
    -p 80:80 -p 443:443 -p 443:443/udp \
    -e "API_DOMAIN=$api_domain" \
    -v "$repo/deploy:/etc/caddy:ro" \
    -v sautuk-caddy-data:/data -v sautuk-caddy-config:/config \
    "$proxy_image" >/dev/null
}

docker build --target runner -t "$image" .
docker build --target migrations -t "sautuk-migrations:$revision" .
# Migrations must be backward compatible with the currently running revision.
docker run --rm --env-file .env "sautuk-migrations:$revision"

docker rm -f "$candidate" >/dev/null 2>&1 || true
# The candidate starts outside the proxy's pool and joins it only once healthy.
docker run -d --name "$candidate" --restart always --env-file .env \
  -e NODE_ENV=production -e RESET_ADMIN_CREDENTIALS=false -e PORT=3000 \
  -e "TRUST_PROXY=$proxy_ip" "$image" >/dev/null
wait_ready "$candidate"

ensure_proxy
docker network connect --alias "$upstream_alias" "$network" "$candidate"
promoted=true

# Let Caddy discover the new container, then drain and remove older releases.
# SIGTERM makes Nest finish in-flight requests; Caddy retries new ones elsewhere.
sleep 3
for old in $(docker ps -a --filter "name=^sautuk-api-" --format '{{.Names}}'); do
  [[ "$old" == "$candidate" ]] && continue
  docker stop --time 30 "$old" >/dev/null 2>&1 || true
  docker rm "$old" >/dev/null 2>&1 || true
done
echo "Released $candidate behind https://$api_domain"
