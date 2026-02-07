# docker-mgmt-api

Lightweight Docker container management API designed as a sidecar for [Homepage](https://github.com/gethomepage/homepage) dashboard. Adds start, stop, and restart buttons directly to your service cards.

![Homepage with management buttons](https://img.shields.io/badge/Homepage-v1.8+-blue)
![Node.js](https://img.shields.io/badge/Node.js-22-green)
![Docker](https://img.shields.io/badge/Docker-Ready-blue)

## Features

- **Start/Stop/Restart** containers from your Homepage dashboard
- **Dynamic service mapping** — reads Homepage's `services.yaml` automatically
- **Protected containers** — prevent accidental stops on critical services
- **Hide stopped services** — declutter your dashboard (persists in localStorage)
- **Same-origin routing** — no CORS issues via Traefik PathPrefix
- **Secure** — connects through Docker socket proxy, not direct socket

## Architecture

```
Browser (Homepage)
  ├── custom.js → injects buttons into service cards
  └── fetch('/api/docker-mgmt/...') → same origin
         │
    Traefik (PathPrefix /api/docker-mgmt → strip → forward)
         │
    docker-mgmt-api (Express, port 3005)
         │
    Docker Socket Proxy (tecnativa/docker-socket-proxy)
         │
    Docker Engine
```

## Quick Start

### 1. Deploy the API

Add to your `docker-compose.yml` (see [docker-compose.yml](docker-compose.yml) for full example):

```yaml
docker-mgmt-api:
  build: https://github.com/Zorvete/docker-mgmt-api.git
  container_name: docker-mgmt-api
  restart: unless-stopped
  volumes:
    - /path/to/homepage/config/services.yaml:/config/services.yaml:ro
  environment:
    - DOCKER_HOST=socket-proxy
    - DOCKER_PORT=2375
    - PROTECTED_CONTAINERS=traefik,homepage
  networks:
    - web
    - socket-proxy
  labels:
    - "traefik.enable=true"
    - "traefik.http.routers.docker-mgmt.rule=Host(`home.example.com`) && PathPrefix(`/api/docker-mgmt`)"
    - "traefik.http.routers.docker-mgmt.entrypoints=websecure"
    - "traefik.http.routers.docker-mgmt.tls=true"
    - "traefik.http.routers.docker-mgmt.service=docker-mgmt"
    - "traefik.http.middlewares.strip-docker-mgmt.stripprefix.prefixes=/api/docker-mgmt"
    - "traefik.http.routers.docker-mgmt.middlewares=strip-docker-mgmt"
    - "traefik.http.services.docker-mgmt.loadbalancer.server.port=3005"
```

### 2. Copy Homepage customizations

Copy `custom.js` and `custom.css` from the [homepage/](homepage/) directory into your Homepage config directory (where your `services.yaml` lives).

### 3. Restart Homepage

```bash
docker compose restart homepage
```

## Configuration

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3005` | API listen port |
| `DOCKER_HOST` | _(socket)_ | Docker socket proxy hostname. If unset, uses `/var/run/docker.sock` |
| `DOCKER_PORT` | `2375` | Docker socket proxy port |
| `PROTECTED_CONTAINERS` | `traefik,homepage,unbound,adguard` | Comma-separated containers that cannot be stopped |
| `SERVICES_YAML` | `/config/services.yaml` | Path to Homepage services.yaml |

### Docker Socket Options

**Option A: Socket Proxy (recommended)**
```yaml
environment:
  - DOCKER_HOST=socket-proxy
  - DOCKER_PORT=2375
networks:
  - socket-proxy
```

Requires [tecnativa/docker-socket-proxy](https://github.com/Tecnativa/docker-socket-proxy) with `CONTAINERS=1`, `POST=1`, `ALLOW_START=1`, `ALLOW_STOP=1`, `ALLOW_RESTARTS=1`.

**Option B: Direct Socket**
```yaml
volumes:
  - /var/run/docker.sock:/var/run/docker.sock
```

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/mapping` | Returns `{ mapping: {displayName: containerName}, protected: [...] }` |
| `GET` | `/containers` | Returns `[{ name, status }]` for all containers |
| `GET` | `/reload` | Reloads mapping from services.yaml without restart |
| `POST` | `/containers/:name/start` | Start a container |
| `POST` | `/containers/:name/stop` | Stop a container (blocked for protected) |
| `POST` | `/containers/:name/restart` | Restart a container |

## How It Works

1. On startup, the API reads Homepage's `services.yaml` and builds a mapping of display names to Docker container names
2. Homepage's `custom.js` fetches this mapping and container statuses on page load
3. For each service card with a matching container, buttons are injected into the DOM
4. Buttons call the API to start/stop/restart, then refresh the status display
5. Container statuses are polled every 15 seconds
6. Hidden services are stored in `localStorage` and persist across page reloads

## License

MIT
