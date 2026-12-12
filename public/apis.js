let allEndpoints = [];

function createElement(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function renderSummary(internal, external) {
  const summaryEl = document.getElementById('api-summary');
  if (!summaryEl) return;

  const getCount = internal.filter((e) => e.method === 'GET').length;
  const postCount = internal.filter((e) => e.method === 'POST').length;
  const confirmCount = internal.filter((e) => e.requiresConfirmation).length;

  summaryEl.textContent = '';
  const items = [
    { label: 'Endpoints internos', value: `${internal.length} (${getCount} GET · ${postCount} POST)` },
    { label: 'Acciones con confirmación', value: `${confirmCount} endpoints de guardado` },
    { label: 'APIs externas', value: `${external.length} servicios conectados` },
  ];

  for (const item of items) {
    const card = createElement('div', 'mini-card');
    card.append(createElement('h4', '', item.label), createElement('p', '', item.value));
    summaryEl.appendChild(card);
  }
}

function renderEndpoints(filter) {
  const container = document.getElementById('internal-apis-list');
  if (!container) return;

  const filtered = allEndpoints.filter((ep) => {
    if (filter === 'GET') return ep.method === 'GET';
    if (filter === 'POST') return ep.method === 'POST';
    if (filter === 'save') return ep.requiresConfirmation || ep.path.includes('itineraries');
    if (filter === 'ai') return ep.path.includes('analyze') || ep.path.includes('chat') || ep.path.includes('prompts');
    return true;
  });

  container.textContent = '';
  for (const ep of filtered) {
    const card = createElement('div', 'mini-card');

    const topRow = createElement('div', 'api-row');
    const methodClass = ep.method === 'GET' ? 'pill-implemented' : 'pill-skeleton';
    topRow.append(
      createElement('span', `pill ${methodClass}`, ep.method),
      createElement('code', '', ep.path),
      createElement('span', 'pill pill-contract_ready', ep.operationType),
      createElement('span', 'muted', ep.phase),
    );

    const flags = [];
    if (ep.modifiesState) flags.push('Modifica estado');
    if (ep.requiresConfirmation) flags.push('Requiere confirmación');
    if (!ep.modifiesState && !ep.requiresConfirmation) flags.push('Solo lectura');

    card.append(
      topRow,
      createElement('p', '', ep.description),
      createElement('p', '', `Comportamiento: ${flags.join(' · ')}`),
      createElement('p', '', `Respuesta: ${ep.responseSummary}`),
    );

    if (ep.requestExample) {
      const reqLine = createElement('p', '', 'Entrada: ');
      reqLine.appendChild(createElement('code', '', ep.requestExample));
      card.appendChild(reqLine);
    }

    if (ep.method === 'GET' && !ep.path.includes(':id') && !ep.path.includes('search')) {
      const testBtn = createElement('button', 'btn-secondary api-test-btn', `Probar ${ep.path}`);
      testBtn.type = 'button';
      const pre = createElement('pre', 'json-box');
      pre.hidden = true;

      testBtn.addEventListener('click', async () => {
        testBtn.disabled = true;
        try {
          const res = await fetch(ep.path);
          const json = await res.json();
          pre.textContent = JSON.stringify(json, null, 2);
          pre.hidden = false;
        } catch (err) {
          pre.textContent = `Error: ${err.message}`;
          pre.hidden = false;
        } finally {
          testBtn.disabled = false;
        }
      });

      card.append(testBtn, pre);
    }

    container.appendChild(card);
  }
}

function renderExternalApis(external) {
  const container = document.getElementById('external-apis-list');
  if (!container) return;

  container.textContent = '';
  for (const api of external) {
    const card = createElement('div', 'mini-card');
    card.append(
      createElement('h4', '', api.name),
      createElement('p', '', api.purpose),
      createElement('p', '', `Autenticación: ${api.auth}`),
      createElement('p', '', `Límites: ${api.usageLimit}`),
    );
    container.appendChild(card);
  }
}

async function initApiCatalog() {
  try {
    const res = await fetch('/api/endpoints');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    allEndpoints = data.internalEndpoints ?? [];
    renderSummary(allEndpoints, data.externalApis ?? []);
    renderEndpoints('all');
    renderExternalApis(data.externalApis ?? []);
  } catch (error) {
    const container = document.getElementById('internal-apis-list');
    if (container) {
      container.textContent = `Error cargando el catálogo de APIs: ${error.message}`;
    }
  }

  for (const btn of document.querySelectorAll('[data-filter]')) {
    btn.addEventListener('click', () => {
      const filter = btn.getAttribute('data-filter') || 'all';
      renderEndpoints(filter);
    });
  }
}

initApiCatalog();
