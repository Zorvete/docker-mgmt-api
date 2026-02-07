const express = require('express');
const Docker = require('dockerode');
const { readFileSync } = require('fs');
const YAML = require('yaml');

const app = express();

// Connect via socket proxy (TCP) or direct socket, configurable via env
const dockerOpts = process.env.DOCKER_HOST
  ? { host: process.env.DOCKER_HOST, port: parseInt(process.env.DOCKER_PORT || '2375') }
  : { socketPath: '/var/run/docker.sock' };
const docker = new Docker(dockerOpts);

const PROTECTED = new Set(
  (process.env.PROTECTED_CONTAINERS || 'traefik,homepage,unbound,adguard').split(',')
);
const PORT = parseInt(process.env.PORT || '3005');

// Parse services.yaml to build displayName → containerName mapping
function loadMapping() {
  const configPath = process.env.SERVICES_YAML || '/config/services.yaml';
  try {
    const raw = readFileSync(configPath, 'utf8');
    const groups = YAML.parse(raw);
    const mapping = {};
    for (const group of groups) {
      for (const [, serviceList] of Object.entries(group)) {
        if (!Array.isArray(serviceList)) continue;
        for (const serviceObj of serviceList) {
          for (const [displayName, config] of Object.entries(serviceObj)) {
            if (config && config.container) {
              mapping[displayName] = config.container;
            }
          }
        }
      }
    }
    return mapping;
  } catch (err) {
    console.error('Failed to load services.yaml:', err.message);
    return {};
  }
}

let serviceMapping = loadMapping();
console.log(`Loaded ${Object.keys(serviceMapping).length} service mappings`);

// GET /mapping — return displayName → containerName map
app.get('/mapping', (req, res) => {
  res.json({ mapping: serviceMapping, protected: [...PROTECTED] });
});

// GET /reload — reload mapping from services.yaml without full restart
app.get('/reload', (req, res) => {
  serviceMapping = loadMapping();
  console.log(`Reloaded ${Object.keys(serviceMapping).length} service mappings`);
  res.json({ ok: true, count: Object.keys(serviceMapping).length });
});

// GET /containers — list all containers with status
app.get('/containers', async (req, res) => {
  try {
    const containers = await docker.listContainers({ all: true });
    const result = containers.map(c => ({
      name: c.Names[0].replace(/^\//, ''),
      status: c.State,
    }));
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /containers/:name/:action — manage a container
app.post('/containers/:name/:action', async (req, res) => {
  const { name, action } = req.params;

  if (!['start', 'stop', 'restart'].includes(action)) {
    return res.status(400).json({ error: 'Invalid action. Use start, stop, or restart.' });
  }

  if (action === 'stop' && PROTECTED.has(name)) {
    return res.status(403).json({ error: `Cannot stop protected container: ${name}` });
  }

  try {
    const container = docker.getContainer(name);
    await container[action]();
    const info = await container.inspect();
    res.json({ ok: true, name, status: info.State.Status });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`docker-mgmt-api listening on port ${PORT}`);
  console.log(`Docker connection: ${dockerOpts.host ? `${dockerOpts.host}:${dockerOpts.port}` : dockerOpts.socketPath}`);
});
