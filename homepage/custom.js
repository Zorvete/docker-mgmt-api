// Homepage Container Management Buttons
// Injects start/stop, restart, and hide buttons into service cards
// Talks to docker-mgmt-api sidecar at /api/docker-mgmt/*

(function () {
  const API = '/api/docker-mgmt';
  const POLL_INTERVAL = 15000;
  const HIDDEN_KEY = 'homepage-hidden-services';
  const INJECTED_ATTR = 'data-mgmt-injected';

  let containerMap = {};   // displayName → containerName
  let protectedList = [];  // containers that can't be stopped
  let containerStates = {}; // containerName → status

  // --- Helpers ---

  function getHidden() {
    try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]'); }
    catch { return []; }
  }

  function setHidden(list) {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(list));
  }

  async function apiCall(path, method = 'GET') {
    const res = await fetch(`${API}${path}`, { method });
    return res.json();
  }

  // --- Button creation ---

  function createBtn(label, className, title, onClick) {
    const btn = document.createElement('button');
    btn.className = `mgmt-btn mgmt-${className}`;
    btn.textContent = label;
    btn.title = title;
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.classList.add('mgmt-loading');
      btn.disabled = true;
      try {
        await onClick();
      } catch (err) {
        console.error('Container action failed:', err);
      } finally {
        btn.classList.remove('mgmt-loading');
        btn.disabled = false;
        await refreshStates();
      }
    });
    return btn;
  }

  // --- Core logic ---

  function injectButtons() {
    const cards = document.querySelectorAll('li.service');

    cards.forEach(card => {
      const displayName = card.getAttribute('data-name');
      if (!displayName || !containerMap[displayName]) return;

      const containerName = containerMap[displayName];
      const state = containerStates[containerName] || 'unknown';
      const isProtected = protectedList.includes(containerName);
      const isRunning = ['running'].includes(state);
      const isStopped = ['exited', 'created', 'dead'].includes(state);
      const hidden = getHidden();

      // Apply hidden state
      if (hidden.includes(displayName) && isStopped) {
        card.classList.add('mgmt-hidden-service');
      } else {
        card.classList.remove('mgmt-hidden-service');
      }

      // Find or create button bar
      const titleRow = card.querySelector('.service-title');
      if (!titleRow) return;

      let bar = card.querySelector('.mgmt-bar');
      if (bar) bar.remove(); // Rebuild on every refresh

      bar = document.createElement('div');
      bar.className = 'mgmt-bar';

      if (isProtected) {
        // Protected: restart only
        bar.appendChild(createBtn('↻', 'restart', `Restart ${containerName}`, () =>
          apiCall(`/containers/${containerName}/restart`, 'POST')
        ));
      } else if (isRunning) {
        // Running: stop + restart
        bar.appendChild(createBtn('⏹', 'stop', `Stop ${containerName}`, () =>
          apiCall(`/containers/${containerName}/stop`, 'POST')
        ));
        bar.appendChild(createBtn('↻', 'restart', `Restart ${containerName}`, () =>
          apiCall(`/containers/${containerName}/restart`, 'POST')
        ));
      } else if (isStopped) {
        // Stopped: start + restart + hide
        bar.appendChild(createBtn('▶', 'start', `Start ${containerName}`, () =>
          apiCall(`/containers/${containerName}/start`, 'POST')
        ));
        bar.appendChild(createBtn('↻', 'restart', `Restart ${containerName}`, () =>
          apiCall(`/containers/${containerName}/restart`, 'POST')
        ));
        bar.appendChild(createBtn('👁', 'hide', `Hide ${displayName}`, async () => {
          const h = getHidden();
          if (!h.includes(displayName)) { h.push(displayName); setHidden(h); }
        }));
      } else {
        // Unknown state: just restart
        bar.appendChild(createBtn('↻', 'restart', `Restart ${containerName}`, () =>
          apiCall(`/containers/${containerName}/restart`, 'POST')
        ));
      }

      titleRow.appendChild(bar);
    });

    updateHiddenBadge();
  }

  // --- Hidden services badge ---

  function updateHiddenBadge() {
    const hidden = getHidden();
    // Only count services that are actually stopped
    const activeHidden = hidden.filter(name => {
      const cn = containerMap[name];
      return cn && ['exited', 'created', 'dead'].includes(containerStates[cn] || '');
    });

    let badge = document.getElementById('mgmt-hidden-badge');

    if (activeHidden.length === 0) {
      if (badge) badge.remove();
      return;
    }

    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'mgmt-hidden-badge';
      document.body.appendChild(badge);
    }

    badge.innerHTML = '';
    const toggle = document.createElement('button');
    toggle.className = 'mgmt-badge-toggle';
    toggle.textContent = `${activeHidden.length} hidden`;
    toggle.addEventListener('click', () => {
      const panel = badge.querySelector('.mgmt-badge-panel');
      if (panel) panel.classList.toggle('mgmt-badge-open');
    });
    badge.appendChild(toggle);

    const panel = document.createElement('div');
    panel.className = 'mgmt-badge-panel';
    activeHidden.forEach(name => {
      const row = document.createElement('div');
      row.className = 'mgmt-badge-row';
      const label = document.createElement('span');
      label.textContent = name;
      const unhide = document.createElement('button');
      unhide.className = 'mgmt-btn mgmt-start';
      unhide.textContent = 'Show';
      unhide.addEventListener('click', () => {
        setHidden(getHidden().filter(n => n !== name));
        injectButtons();
      });
      row.appendChild(label);
      row.appendChild(unhide);
      panel.appendChild(row);
    });
    badge.appendChild(panel);
  }

  // --- Data fetching ---

  async function loadMapping() {
    try {
      const data = await apiCall('/mapping');
      containerMap = data.mapping || {};
      protectedList = data.protected || [];
    } catch (err) {
      console.error('Failed to load container mapping:', err);
    }
  }

  async function refreshStates() {
    try {
      const containers = await apiCall('/containers');
      containerStates = {};
      containers.forEach(c => { containerStates[c.name] = c.status; });
      injectButtons();
    } catch (err) {
      console.error('Failed to refresh container states:', err);
    }
  }

  // --- Init ---

  async function init() {
    await loadMapping();
    if (Object.keys(containerMap).length === 0) {
      console.warn('docker-mgmt-api: No container mapping loaded, retrying in 5s...');
      setTimeout(init, 5000);
      return;
    }
    await refreshStates();
    setInterval(refreshStates, POLL_INTERVAL);

    // Watch for dynamic DOM changes (Homepage re-renders on navigation)
    const observer = new MutationObserver((mutations) => {
      const hasNewServices = mutations.some(m =>
        [...m.addedNodes].some(n => n.nodeType === 1 && (n.matches?.('li.service') || n.querySelector?.('li.service')))
      );
      if (hasNewServices) injectButtons();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // Wait for page to be ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
