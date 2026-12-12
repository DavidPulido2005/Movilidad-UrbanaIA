const STATUS_LABELS = {
  implemented: 'Implementado',
  contract_ready: 'Contrato listo',
  skeleton: 'Esqueleto',
};

const VALIDATION_LABELS = {
  valid: 'Entrada válida',
  insufficient: 'Información insuficiente',
  contradictory: 'Información contradictoria',
  out_of_domain: 'Ajeno al dominio urbano',
};

const PRESETS = {
  valid:
    'Estoy frente a la Estación Central con mi madre en silla de ruedas y necesitamos llegar a un centro de salud con rampa después de las 19:00, evitando trasbordos largos.',
  insufficient: 'Necesito ayuda para moverme hoy.',
  contradictory:
    'Voy en silla de ruedas y necesito la ruta peatonal más rápida usando puentes con escaleras empinadas para caminar 250 km en 20 minutos.',
  out_of_domain: 'Dame una receta paso a paso para preparar lasaña vegetariana en el horno.',
};

let selectedImage = null;
let currentCaseRecord = null;

function createElement(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    reader.readAsDataURL(file);
  });
}

async function checkHealth() {
  const target = document.getElementById('health-status');
  if (!target) return;

  try {
    const response = await fetch('/api/health');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    target.textContent = '';

    const statusBadge = createElement(
      'span',
      data.aiConfigured ? 'status-ok' : 'status-warn',
      data.aiConfigured ? 'Conectado y listo' : 'Servidor activo (falta GEMINI_API_KEY en .env)',
    );

    target.append(
      statusBadge,
      document.createTextNode(' — IA: '),
      createElement('code', '', `${data.aiProvider} (${data.aiModel})`),
      document.createTextNode(', mapas: '),
      createElement('code', '', data.geoProvider),
    );
  } catch (error) {
    target.textContent = `No se pudo conectar con el servidor: ${error.message}`;
  }
}

async function loadArchitecture() {
  const scopeIn = document.getElementById('scope-in');
  const scopeOut = document.getElementById('scope-out');
  const usersList = document.getElementById('users-list');
  const archGrid = document.getElementById('architecture-grid');
  if (!scopeIn || !scopeOut || !usersList || !archGrid) return;

  try {
    const response = await fetch('/api/architecture');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    scopeIn.textContent = '';
    for (const item of data.scope.inScope) {
      scopeIn.appendChild(createElement('li', '', item));
    }

    scopeOut.textContent = '';
    for (const item of data.scope.outOfScope) {
      scopeOut.appendChild(createElement('li', '', item));
    }

    usersList.textContent = '';
    for (const user of data.users) {
      const card = createElement('div', 'mini-card');
      card.append(createElement('h4', '', user.profile), createElement('p', '', user.goal));
      usersList.appendChild(card);
    }

    archGrid.textContent = '';
    for (const component of data.components) {
      const card = createElement('div', 'mini-card');
      const statusLabel = STATUS_LABELS[component.status] ?? component.status;
      const modulesWrap = createElement('div', 'modules');
      for (const mod of component.modules) {
        modulesWrap.appendChild(createElement('code', '', mod));
      }

      card.append(
        createElement('span', `pill pill-${component.status}`, statusLabel),
        createElement('h4', '', component.layer),
        createElement('p', '', component.description),
        modulesWrap,
      );
      archGrid.appendChild(card);
    }
  } catch (error) {
    archGrid.textContent = `Error cargando arquitectura: ${error.message}`;
  }
}

async function loadPromptSpec() {
  const container = document.getElementById('prompt-spec-view');
  if (!container) return;

  try {
    const response = await fetch('/api/prompts');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const spec = await response.json();

    container.textContent = '';
    const list = createElement('div', 'form-stack');

    const instCard = createElement('div', 'mini-card');
    instCard.append(createElement('h4', '', `Instrucciones (${spec.id})`), createElement('p', '', spec.instructions));

    const ctxCard = createElement('div', 'mini-card');
    ctxCard.append(createElement('h4', '', 'Contexto'), createElement('p', '', spec.context));

    const constCard = createElement('div', 'mini-card');
    const constList = createElement('ul', 'list');
    for (const item of spec.constraints) {
      constList.appendChild(createElement('li', '', item));
    }
    constCard.append(createElement('h4', '', 'Restricciones'), constList);

    const fmtCard = createElement('div', 'mini-card');
    fmtCard.append(createElement('h4', '', 'Formato de respuesta'), createElement('p', '', spec.outputFormatDescription));

    list.append(instCard, ctxCard, constCard, fmtCard);
    container.appendChild(list);
  } catch (error) {
    container.textContent = `No se pudo cargar la especificación de prompts: ${error.message}`;
  }
}

async function loadToolsCatalog() {
  const listEl = document.getElementById('tools-list');
  if (!listEl) return;

  try {
    const response = await fetch('/api/tools');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    listEl.textContent = '';
    for (const tool of data.tools ?? []) {
      const confirmNote = tool.requiresConfirmation ? ' · requiere confirmación' : '';
      const li = createElement('li', '');
      li.append(
        createElement('code', '', tool.name),
        document.createTextNode(` (${tool.category}${confirmNote}): ${tool.description}`),
      );
      listEl.appendChild(li);
    }
  } catch (error) {
    listEl.textContent = `Error cargando herramientas: ${error.message}`;
  }
}

async function loadAgentsSpec() {
  const container = document.getElementById('agents-spec-view');
  if (!container) return;

  try {
    const response = await fetch('/api/agents');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const spec = await response.json();

    container.textContent = '';
    const orchCard = createElement('div', 'mini-card');
    const rulesList = createElement('ul', 'list');
    for (const rule of spec.flowRules ?? []) {
      rulesList.appendChild(createElement('li', '', rule));
    }
    orchCard.append(
      createElement('h4', '', `${spec.name} (${spec.id})`),
      createElement('p', '', spec.responsibility),
      rulesList,
    );
    container.appendChild(orchCard);

    const agentsGrid = createElement('div', 'grid-two');
    for (const agent of spec.agents ?? []) {
      const card = createElement('div', 'mini-card');
      card.append(
        createElement('h4', '', `${agent.name} (${agent.id})`),
        createElement('p', '', `Objetivo: ${agent.objective}`),
        createElement('p', '', `Herramientas: ${(agent.availableTools ?? []).join(', ')}`),
        createElement('p', '', `Decisiones: ${(agent.decisions ?? []).join(' · ')}`),
      );
      agentsGrid.appendChild(card);
    }
    container.appendChild(agentsGrid);
  } catch (error) {
    container.textContent = `Error cargando agentes: ${error.message}`;
  }
}

async function loadSavedItineraries() {
  const container = document.getElementById('itineraries-list');
  if (!container) return;

  try {
    const response = await fetch('/api/itineraries');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    container.textContent = '';
    if (!data.itineraries || data.itineraries.length === 0) {
      container.appendChild(
        createElement('p', 'muted', 'Aún no hay itinerarios guardados. Analiza un caso y confirma el guardado.'),
      );
      return;
    }

    for (const item of data.itineraries) {
      const card = createElement('div', 'mini-card');
      card.append(
        createElement('span', 'pill pill-implemented', `Guardado · ${item.id}`),
        createElement('h4', '', item.title),
        createElement('p', '', `${item.origin} → ${item.destination} (${item.recommendedMode})`),
        createElement('p', '', `Caso: ${item.caseId} · Acción: ${item.actionId}`),
        createElement('p', '', item.notes),
      );
      container.appendChild(card);
    }
  } catch (error) {
    container.textContent = `Error cargando itinerarios: ${error.message}`;
  }
}

async function loadKnowledgeSources() {
  const listEl = document.getElementById('knowledge-list');
  if (!listEl) return;

  try {
    const response = await fetch('/api/knowledge');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    listEl.textContent = '';
    if (!data.sources || data.sources.length === 0) {
      listEl.appendChild(createElement('li', 'muted', 'No hay documentos cargados todavía.'));
      return;
    }

    for (const src of data.sources) {
      const originLabel = src.origin === 'uploaded' ? 'cargado' : 'base';
      listEl.appendChild(
        createElement(
          'li',
          '',
          `${src.fileName} (${src.format.toUpperCase()} · ${originLabel} · ${src.chunksCount} fragmentos)`,
        ),
      );
    }
  } catch (error) {
    listEl.textContent = `Error listando fuentes: ${error.message}`;
  }
}

function renderRagMatches(container, matches) {
  container.hidden = false;
  container.textContent = '';

  if (!matches || matches.length === 0) {
    container.appendChild(createElement('p', 'muted', 'No se encontraron fragmentos relevantes para esa consulta.'));
    return;
  }

  for (const chunk of matches) {
    const card = createElement('div', 'mini-card');
    card.append(
      createElement('h4', '', `${chunk.source} (score: ${chunk.score})`),
      createElement('p', '', chunk.content),
    );
    container.appendChild(card);
  }
}

function renderGeoPlaces(container, data) {
  container.hidden = false;
  container.textContent = '';

  if (data.status === 'error') {
    const box = createElement('div', 'alert-box alert-error');
    box.append(createElement('h4', '', 'Error de geolocalización'), createElement('p', '', data.error || 'Error externo.'));
    container.appendChild(box);
    return;
  }

  if (!data.results || data.results.length === 0) {
    container.appendChild(createElement('p', 'muted', 'No se encontraron ubicaciones coincidentes en OpenStreetMap.'));
    return;
  }

  for (const place of data.results) {
    const card = createElement('div', 'mini-card');
    const link = createElement('a', '', 'Abrir en OpenStreetMap');
    link.href = place.osmUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';

    card.append(
      createElement('h4', '', place.displayName),
      createElement('p', '', `Coordenadas: ${place.lat.toFixed(5)}, ${place.lon.toFixed(5)} · Tipo: ${place.category}/${place.type}`),
      link,
    );
    container.appendChild(card);
  }

  container.appendChild(createElement('p', 'muted', data.attribution));
}

async function resolvePendingAction(actionId, confirm) {
  const response = await fetch(`/api/actions/${encodeURIComponent(actionId)}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm }),
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || `Error HTTP ${response.status}`);
  }

  if (currentCaseRecord) {
    const refreshed = await fetch(`/api/cases/${encodeURIComponent(currentCaseRecord.id)}`);
    if (refreshed.ok) {
      currentCaseRecord = await refreshed.json();
      renderAnalysisResult(currentCaseRecord);
    }
  }
  await loadSavedItineraries();
  await loadCasesHistory();
  return payload;
}

async function prepareItineraryAction(caseId) {
  const response = await fetch(`/api/cases/${encodeURIComponent(caseId)}/actions/save-itinerary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || `Error HTTP ${response.status}`);
  }

  const refreshed = await fetch(`/api/cases/${encodeURIComponent(caseId)}`);
  if (refreshed.ok) {
    currentCaseRecord = await refreshed.json();
    renderAnalysisResult(currentCaseRecord);
  }
  await loadCasesHistory();
}

function renderAnalysisResult(caseRecord) {
  currentCaseRecord = caseRecord;
  const container = document.getElementById('analysis-output');
  if (!container) return;

  const { analysis } = caseRecord;
  container.hidden = false;
  container.textContent = '';

  const header = createElement('div', '');
  const label = VALIDATION_LABELS[analysis.validationStatus] ?? analysis.validationStatus;
  header.append(
    createElement('span', `pill pill-${analysis.validationStatus}`, label),
    createElement('h3', '', `Resumen del análisis (${caseRecord.id} · estado: ${caseRecord.status})`),
    createElement('p', '', analysis.summary),
  );
  container.appendChild(header);

  if (analysis.needsClarification) {
    const alert = createElement('div', 'alert-box');
    alert.appendChild(createElement('h4', '', 'Se requieren aclaraciones antes de recomendar'));

    if (analysis.issues.length > 0) {
      const issuesList = createElement('ul', 'list');
      for (const issue of analysis.issues) {
        issuesList.appendChild(createElement('li', '', issue));
      }
      alert.append(createElement('p', 'muted', 'Observaciones detectadas:'), issuesList);
    }

    if (analysis.clarificationQuestions.length > 0) {
      const qList = createElement('ul', 'list');
      for (const question of analysis.clarificationQuestions) {
        qList.appendChild(createElement('li', '', question));
      }
      alert.append(createElement('p', 'muted', 'Preguntas sugeridas:'), qList);
    }

    container.appendChild(alert);
  }

  const profileGrid = createElement('div', 'grid-two');

  const mobCard = createElement('div', 'mini-card');
  mobCard.append(
    createElement('h4', '', 'Perfil de movilidad extraído'),
    createElement('p', '', `Origen: ${analysis.mobilityProfile.originHint || 'No especificado'}`),
    createElement('p', '', `Destino/Servicio: ${analysis.mobilityProfile.destinationOrService || 'No especificado'}`),
    createElement('p', '', `Categoría: ${analysis.mobilityProfile.serviceCategory} · Urgencia: ${analysis.mobilityProfile.urgency}`),
    createElement('p', '', `Modos: ${analysis.mobilityProfile.preferredModes.join(', ') || 'No definidos'}`),
    createElement('p', '', `Accesibilidad: ${analysis.mobilityProfile.accessibilityNeeds.join(', ') || 'Ninguna indicada'}`),
    createElement('p', '', `Fuentes citadas: ${analysis.sourcesCited.join(', ') || 'Ninguna'}`),
  );

  const visCard = createElement('div', 'mini-card');
  visCard.append(
    createElement('h4', '', 'Hallazgos visuales (multimodal)'),
    createElement('p', '', `Imagen adjunta: ${analysis.visualFindings.imageProvided ? 'Sí' : 'No'}`),
    createElement('p', '', `Coherencia texto-imagen: ${analysis.visualFindings.textImageAlignment}`),
    createElement('p', '', `Contexto visual: ${analysis.visualFindings.urbanContext || 'N/A'}`),
    createElement('p', '', `Elementos: ${analysis.visualFindings.detectedElements.join(', ') || 'Ninguno'}`),
  );

  profileGrid.append(mobCard, visCard);
  container.appendChild(profileGrid);

  if (caseRecord.toolExecutions && caseRecord.toolExecutions.length > 0) {
    const toolsWrap = createElement('div', '');
    toolsWrap.appendChild(createElement('h3', '', `Herramientas seleccionadas por el modelo (${caseRecord.toolExecutions.length})`));
    const stack = createElement('div', 'stack-sm');
    for (const exec of caseRecord.toolExecutions) {
      const card = createElement('div', 'mini-card');
      card.append(
        createElement('h4', '', `${exec.toolName} (${exec.status})`),
        createElement('p', '', exec.summary),
      );
      stack.appendChild(card);
    }
    toolsWrap.appendChild(stack);
    container.appendChild(toolsWrap);
  }

  if (caseRecord.orchestration) {
    const orchWrap = createElement('div', '');
    orchWrap.appendChild(
      createElement('h3', '', `Orquestación y decisiones de agentes (${caseRecord.orchestration.flow})`),
    );
    const grid = createElement('div', 'grid-two');
    for (const dec of caseRecord.orchestration.decisions ?? []) {
      const card = createElement('div', 'mini-card');
      card.append(
        createElement('span', `pill ${dec.executed ? 'pill-implemented' : 'pill-insufficient'}`, dec.executed ? 'Ejecutado' : 'Omitido'),
        createElement('h4', '', `${dec.agent} → ${dec.decision}`),
        createElement('p', '', dec.reason),
      );
      grid.appendChild(card);
    }
    orchWrap.appendChild(grid);
    container.appendChild(orchWrap);
  }

  // Fase 4: Acciones internas y confirmación explícita del usuario
  const actionWrap = createElement('div', '');
  actionWrap.appendChild(createElement('h3', '', 'Acciones sobre registros (requieren confirmación)'));
  const pendingList = caseRecord.pendingActions ?? [];

  if (pendingList.length === 0) {
    const prepBtn = createElement(
      'button',
      'btn-secondary',
      'Preparar guardado de recomendación / itinerario',
    );
    prepBtn.type = 'button';
    prepBtn.addEventListener('click', async () => {
      prepBtn.disabled = true;
      try {
        await prepareItineraryAction(caseRecord.id);
      } catch (error) {
        renderError(error.message);
      }
    });
    actionWrap.appendChild(prepBtn);
  } else {
    const actionStack = createElement('div', 'stack-sm');
    for (const act of pendingList) {
      const card = createElement('div', act.status === 'pending_confirmation' ? 'alert-box' : 'mini-card');
      card.append(
        createElement('h4', '', `${act.description} [${act.status}]`),
        createElement(
          'p',
          '',
          `Origen: ${act.payload.origin} → Destino: ${act.payload.destination} · Modo: ${act.payload.recommendedMode}`,
        ),
      );

      if (act.status === 'pending_confirmation') {
        const btnRow = createElement('div', 'actions-row');
        const confirmBtn = createElement('button', 'btn-success', 'Confirmar y guardar itinerario');
        confirmBtn.type = 'button';
        const cancelBtn = createElement('button', 'btn-danger', 'Cancelar acción');
        cancelBtn.type = 'button';

        confirmBtn.addEventListener('click', async () => {
          confirmBtn.disabled = true;
          cancelBtn.disabled = true;
          try {
            await resolvePendingAction(act.id, true);
          } catch (error) {
            renderError(error.message);
          }
        });

        cancelBtn.addEventListener('click', async () => {
          confirmBtn.disabled = true;
          cancelBtn.disabled = true;
          try {
            await resolvePendingAction(act.id, false);
          } catch (error) {
            renderError(error.message);
          }
        });

        btnRow.append(confirmBtn, cancelBtn);
        card.appendChild(btnRow);
      } else if (act.resultId) {
        card.appendChild(createElement('p', 'status-ok', `Ejecutada efectivamente · Itinerario guardado: ${act.resultId}`));
      }

      actionStack.appendChild(card);
    }
    actionWrap.appendChild(actionStack);
  }
  container.appendChild(actionWrap);

  if (caseRecord.ragSources && caseRecord.ragSources.length > 0) {
    const ragWrap = createElement('div', '');
    ragWrap.appendChild(createElement('h3', '', `Fuentes propias recuperadas por RAG (${caseRecord.ragSources.length})`));
    const ragStack = createElement('div', 'stack-sm');
    renderRagMatches(ragStack, caseRecord.ragSources);
    ragWrap.appendChild(ragStack);
    container.appendChild(ragWrap);
  }

  if (caseRecord.geoContext?.route) {
    const route = caseRecord.geoContext.route;
    const geoCard = createElement('div', 'mini-card');
    if (route.status === 'ok') {
      geoCard.append(
        createElement('h4', '', `Ruta geográfica real (${route.provider})`),
        createElement('p', '', `Origen: ${route.origin?.displayName}`),
        createElement('p', '', `Destino: ${route.destination?.displayName}`),
        createElement(
          'p',
          '',
          `Distancia: ${route.distanceKm} km (${route.distanceMeters} m) · Duración estimada (${route.profile}): ${route.durationMinutes} min${route.usedFallbackEstimate ? ' [estimación Haversine]' : ''}`,
        ),
        createElement('p', '', route.attribution),
      );
    } else {
      geoCard.append(createElement('h4', '', 'Nota de geolocalización'), createElement('p', '', route.error || 'Sin resultados.'));
    }
    container.appendChild(geoCard);
  } else if (caseRecord.geoContext?.search) {
    const geoWrap = createElement('div', '');
    geoWrap.appendChild(createElement('h3', '', 'Resultados geográficos (OpenStreetMap)'));
    const geoStack = createElement('div', 'stack-sm');
    renderGeoPlaces(geoStack, caseRecord.geoContext.search);
    geoWrap.appendChild(geoStack);
    container.appendChild(geoWrap);
  }

  if (analysis.preliminaryRecommendations.length > 0) {
    const recWrap = createElement('div', '');
    recWrap.appendChild(createElement('h3', '', 'Recomendaciones'));
    const recGrid = createElement('div', 'users-grid');
    for (const rec of analysis.preliminaryRecommendations) {
      const card = createElement('div', 'mini-card');
      card.append(
        createElement('h4', '', rec.title),
        createElement('p', '', rec.rationale),
        createElement('p', '', `Modo sugerido: ${rec.suggestedMode}`),
      );
      recGrid.appendChild(card);
    }
    recWrap.appendChild(recGrid);
    container.appendChild(recWrap);
  }

  if (caseRecord.traces && caseRecord.traces.length > 0) {
    const traceWrap = createElement('div', '');
    traceWrap.appendChild(
      createElement('h3', '', `Trazabilidad (agentes, herramientas y fuentes: ${caseRecord.traces.length})`),
    );
    const traceStack = createElement('div', 'stack-sm');
    for (const tr of caseRecord.traces) {
      const card = createElement('div', 'mini-card');
      card.append(
        createElement('h4', '', `${tr.agent} · ${tr.action}`),
        createElement('p', '', tr.summary),
        createElement(
          'p',
          '',
          `Herramientas: ${(tr.toolsUsed ?? []).join(', ') || 'ninguna'} | Fuentes: ${(tr.sourcesUsed ?? []).join(', ') || 'ninguna'}`,
        ),
      );
      traceStack.appendChild(card);
    }
    traceWrap.appendChild(traceStack);
    container.appendChild(traceWrap);
  }

  const jsonDetails = document.createElement('details');
  const jsonSummary = createElement('summary', 'summary-toggle', 'Ver respuesta JSON completa');
  const pre = createElement('pre', 'json-box', JSON.stringify(caseRecord, null, 2));
  jsonDetails.append(jsonSummary, pre);
  container.appendChild(jsonDetails);

  renderChatPanel(caseRecord);
}

function renderChatPanel(caseRecord) {
  const section = document.getElementById('chat-section');
  const caseIdSpan = document.getElementById('chat-case-id');
  const threadEl = document.getElementById('chat-messages');
  if (!section || !caseIdSpan || !threadEl) return;

  section.hidden = false;
  caseIdSpan.textContent = caseRecord.id;
  threadEl.textContent = '';

  const messages = caseRecord.messages ?? [];
  if (messages.length === 0) {
    threadEl.appendChild(
      createElement('p', 'muted', 'Aún no hay preguntas de seguimiento en este caso.'),
    );
    return;
  }

  for (const msg of messages) {
    const bubble = createElement(
      'div',
      `chat-msg ${msg.role === 'user' ? 'chat-user' : 'chat-assistant'}`,
    );
    bubble.append(
      createElement('strong', '', msg.role === 'user' ? 'Tú: ' : 'Asistente: '),
      document.createTextNode(msg.content),
    );

    if (msg.sourcesCited && msg.sourcesCited.length > 0) {
      bubble.appendChild(
        createElement('p', 'muted', `Fuentes: ${msg.sourcesCited.join(', ')}`),
      );
    }

    if (msg.unverifiedNotes && msg.unverifiedNotes.length > 0) {
      bubble.appendChild(
        createElement(
          'p',
          'status-warn',
          `No verificado (requiere confirmación): ${msg.unverifiedNotes.join(' · ')}`,
        ),
      );
    }

    threadEl.appendChild(bubble);
  }
}

function renderError(message) {
  const container = document.getElementById('analysis-output');
  if (!container) return;
  container.hidden = false;
  container.textContent = '';
  const box = createElement('div', 'alert-box alert-error');
  box.append(createElement('h4', '', 'No se pudo completar el análisis'), createElement('p', '', message));
  container.appendChild(box);
}

function setupAnalyzeForm() {
  const form = document.getElementById('analyze-form');
  const descriptionInput = document.getElementById('description-input');
  const originInput = document.getElementById('origin-input');
  const destinationInput = document.getElementById('destination-input');
  const profileInput = document.getElementById('profile-input');
  const locationInput = document.getElementById('location-input');
  const useDeviceLocationBtn = document.getElementById('use-device-location-btn');
  const deviceLocationFeedback = document.getElementById('device-location-feedback');
  const imageInput = document.getElementById('image-input');
  const clearImageBtn = document.getElementById('clear-image-btn');
  const previewWrap = document.getElementById('image-preview-wrap');
  const previewImg = document.getElementById('image-preview');
  const imageMeta = document.getElementById('image-meta');
  const analyzeBtn = document.getElementById('analyze-btn');
  const feedback = document.getElementById('analyze-feedback');

  if (!form || !descriptionInput || !imageInput) return;

  for (const btn of document.querySelectorAll('[data-preset]')) {
    btn.addEventListener('click', () => {
      const key = btn.getAttribute('data-preset');
      if (key && PRESETS[key]) {
        descriptionInput.value = PRESETS[key];
      }
    });
  }

  const clearImage = () => {
    selectedImage = null;
    imageInput.value = '';
    previewWrap.hidden = true;
    clearImageBtn.hidden = true;
    previewImg.removeAttribute('src');
    imageMeta.textContent = '';
  };

  clearImageBtn.addEventListener('click', clearImage);

  let pinController = null;

  const setPinOnMap = (lat, lon, label) => {
    if (pinController) {
      pinController.setPin(lat, lon, label);
    }
  };

  const mapContainer = document.getElementById('origin-map');
  const pinFeedback = document.getElementById('pin-map-feedback');
  const clearPinBtn = document.getElementById('clear-pin-btn');

  if (mapContainer && pinFeedback && clearPinBtn) {
    if (typeof window.L === 'undefined') {
      mapContainer.textContent = 'Mapa interactivo no disponible sin conexión a Leaflet CDN.';
      mapContainer.style.display = 'grid';
      mapContainer.style.placeItems = 'center';
      mapContainer.style.padding = '1rem';
    } else {
      const L = window.L;
      const map = L.map(mapContainer).setView([4.6097, -74.0817], 12);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);

      let marker = null;

      const applyPinCoordinates = async (lat, lon, customLabel) => {
        const coordText = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
        if (originInput) {
          originInput.value = coordText;
        }
        clearPinBtn.hidden = false;
        pinFeedback.textContent = customLabel
          ? `Inicio fijado en: ${customLabel} (${coordText})`
          : `Pin fijado en ${coordText}. Resolviendo dirección...`;

        if (customLabel) return;

        try {
          const response = await fetch(
            `/api/geo/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`,
          );
          const payload = await response.json();
          if (response.ok && payload.status === 'ok' && payload.place?.displayName) {
            pinFeedback.textContent = `Inicio fijado: ${payload.place.displayName} (${coordText})`;
          } else {
            pinFeedback.textContent = `Inicio fijado por coordenadas: ${coordText}`;
          }
        } catch {
          pinFeedback.textContent = `Inicio fijado por coordenadas: ${coordText}`;
        }
      };

      const placeOrMoveMarker = (lat, lon, panTo = false) => {
        if (!marker) {
          marker = L.marker([lat, lon], { draggable: true }).addTo(map);
          marker.on('dragend', () => {
            const pos = marker.getLatLng();
            void applyPinCoordinates(pos.lat, pos.lng);
          });
        } else {
          marker.setLatLng([lat, lon]);
        }
        if (panTo) {
          map.setView([lat, lon], 14);
        }
      };

      map.on('click', (event) => {
        const { lat, lng } = event.latlng;
        placeOrMoveMarker(lat, lng, false);
        void applyPinCoordinates(lat, lng);
      });

      clearPinBtn.addEventListener('click', () => {
        if (marker) {
          map.removeLayer(marker);
          marker = null;
        }
        if (originInput) {
          originInput.value = '';
        }
        clearPinBtn.hidden = true;
        pinFeedback.textContent = 'Haz clic en el mapa para fijar el punto de inicio en "Origen real".';
      });

      pinController = {
        setPin: (lat, lon, label) => {
          placeOrMoveMarker(lat, lon, true);
          void applyPinCoordinates(lat, lon, label);
        },
      };
    }
  }

  if (useDeviceLocationBtn && locationInput && deviceLocationFeedback) {
    const fallbackToPublicIp = async (reasonPrefix) => {
      deviceLocationFeedback.textContent = `${reasonPrefix} Buscando ubicación aproximada por IP pública...`;
      try {
        const res = await fetch('/api/geo/ip');
        const payload = await res.json();
        if (res.ok && payload.status === 'ok' && payload.place?.displayName) {
          locationInput.value = payload.place.displayName;
          setPinOnMap(payload.place.lat, payload.place.lon, payload.place.displayName);
          deviceLocationFeedback.textContent = `Ubicación aproximada por IP pública: ${payload.place.displayName} (${payload.place.lat.toFixed(4)}, ${payload.place.lon.toFixed(4)}).`;
        } else {
          deviceLocationFeedback.textContent = `${reasonPrefix} Tampoco se pudo obtener ubicación por IP (${payload.error || 'error de red'}).`;
        }
      } catch {
        deviceLocationFeedback.textContent = `${reasonPrefix} Falló la consulta de respaldo por IP pública.`;
      } finally {
        useDeviceLocationBtn.disabled = false;
      }
    };

    useDeviceLocationBtn.addEventListener('click', () => {
      useDeviceLocationBtn.disabled = true;

      if (!navigator.geolocation) {
        void fallbackToPublicIp('Navegador sin geolocalización.');
        return;
      }

      deviceLocationFeedback.textContent = 'Solicitando permiso de ubicación del dispositivo...';

      navigator.geolocation.getCurrentPosition(
        async (position) => {
          const { latitude, longitude } = position.coords;
          deviceLocationFeedback.textContent =
            'Ubicación obtenida. Convirtiendo coordenadas con OpenStreetMap...';
          try {
            const response = await fetch(
              `/api/geo/reverse?lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}`,
            );
            const payload = await response.json();
            if (response.ok && payload.status === 'ok' && payload.place?.displayName) {
              locationInput.value = payload.place.displayName;
              setPinOnMap(latitude, longitude, payload.place.displayName);
              deviceLocationFeedback.textContent = `Ubicación del dispositivo cargada (${latitude.toFixed(5)}, ${longitude.toFixed(5)}).`;
            } else {
              locationInput.value = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
              setPinOnMap(latitude, longitude);
              deviceLocationFeedback.textContent =
                'Coordenadas cargadas (no se pudo resolver dirección exacta).';
            }
          } catch {
            locationInput.value = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
            setPinOnMap(latitude, longitude);
            deviceLocationFeedback.textContent =
              'Coordenadas cargadas en el campo de lugar.';
          } finally {
            useDeviceLocationBtn.disabled = false;
          }
        },
        (error) => {
          const reason =
            error.code === error.PERMISSION_DENIED
              ? 'Permiso de ubicación denegado.'
              : error.code === error.POSITION_UNAVAILABLE
                ? 'Ubicación del dispositivo no disponible.'
                : 'Tiempo de espera agotado en dispositivo.';
          void fallbackToPublicIp(reason);
        },
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
      );
    });
  }

  imageInput.addEventListener('change', async () => {
    const file = imageInput.files?.[0];
    if (!file) {
      clearImage();
      return;
    }

    const dataUrl = await readFileAsDataUrl(file);
    selectedImage = {
      name: file.name,
      mimeType: file.type || 'image/jpeg',
      base64: dataUrl,
    };
    previewImg.src = dataUrl;
    imageMeta.textContent = `${file.name} (${Math.round(file.size / 1024)} KB)`;
    previewWrap.hidden = false;
    clearImageBtn.hidden = false;
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    analyzeBtn.disabled = true;
    feedback.textContent = 'Consultando herramientas, RAG, mapas y Gemini...';

    try {
      const response = await fetch('/api/cases/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: descriptionInput.value,
          originQuery: originInput?.value || undefined,
          destinationQuery: destinationInput?.value || undefined,
          routeProfile: profileInput?.value || 'foot',
          locationQuery: locationInput?.value || undefined,
          ...(selectedImage
            ? {
                imageBase64: selectedImage.base64,
                imageMimeType: selectedImage.mimeType,
                imageName: selectedImage.name,
              }
            : {}),
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || `Error HTTP ${response.status}`);
      }

      renderAnalysisResult(payload);
      await loadCasesHistory();
      await loadSavedItineraries();
      feedback.textContent = 'Análisis completado.';
    } catch (error) {
      renderError(error.message);
      feedback.textContent = 'Error en el análisis.';
    } finally {
      analyzeBtn.disabled = false;
    }
  });
}

function setupPhase3Tools() {
  const uploadForm = document.getElementById('upload-doc-form');
  const docInput = document.getElementById('doc-file-input');
  const uploadBtn = document.getElementById('upload-doc-btn');
  const uploadFeedback = document.getElementById('upload-doc-feedback');

  if (uploadForm && docInput) {
    uploadForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const file = docInput.files?.[0];
      if (!file) {
        uploadFeedback.textContent = 'Selecciona un archivo .pdf, .txt o .csv.';
        return;
      }

      uploadBtn.disabled = true;
      uploadFeedback.textContent = 'Procesando documento...';
      try {
        const dataUrl = await readFileAsDataUrl(file);
        const response = await fetch('/api/knowledge/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: file.name,
            contentBase64: dataUrl,
          }),
        });
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error || `Error HTTP ${response.status}`);
        }
        uploadFeedback.textContent = `Cargado: ${payload.document.fileName} (${payload.document.chunksCount} fragmentos).`;
        docInput.value = '';
        await loadKnowledgeSources();
      } catch (error) {
        uploadFeedback.textContent = `Error: ${error.message}`;
      } finally {
        uploadBtn.disabled = false;
      }
    });
  }

  const ragForm = document.getElementById('rag-search-form');
  const ragInput = document.getElementById('rag-query-input');
  const ragOutput = document.getElementById('rag-search-output');

  if (ragForm && ragInput && ragOutput) {
    ragForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const q = ragInput.value.trim();
      if (!q) return;

      const response = await fetch(`/api/knowledge/search?q=${encodeURIComponent(q)}`);
      const payload = await response.json();
      renderRagMatches(ragOutput, payload.matches ?? []);
    });
  }

  const geoForm = document.getElementById('geo-search-form');
  const geoInput = document.getElementById('geo-query-input');
  const geoOutput = document.getElementById('geo-search-output');

  if (geoForm && geoInput && geoOutput) {
    geoForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const q = geoInput.value.trim();
      if (!q) return;

      geoOutput.hidden = false;
      geoOutput.textContent = 'Consultando OpenStreetMap (Nominatim)...';
      const response = await fetch(`/api/geo/search?q=${encodeURIComponent(q)}`);
      const payload = await response.json();
      renderGeoPlaces(geoOutput, payload);
    });
  }
}

function setupChatForm() {
  const form = document.getElementById('chat-form');
  const input = document.getElementById('chat-input');
  const sendBtn = document.getElementById('chat-send-btn');
  const feedback = document.getElementById('chat-feedback');
  if (!form || !input || !sendBtn) return;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!currentCaseRecord) return;
    const message = input.value.trim();
    if (!message) return;

    sendBtn.disabled = true;
    feedback.textContent = 'Consultando historial, fuentes y herramientas...';

    try {
      const response = await fetch(`/api/cases/${encodeURIComponent(currentCaseRecord.id)}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || `Error HTTP ${response.status}`);
      }

      input.value = '';
      const refreshed = await fetch(`/api/cases/${encodeURIComponent(currentCaseRecord.id)}`);
      if (refreshed.ok) {
        currentCaseRecord = await refreshed.json();
        renderAnalysisResult(currentCaseRecord);
      }
      await loadCasesHistory();
      feedback.textContent = 'Respuesta agregada al historial del caso.';
    } catch (error) {
      feedback.textContent = `Error en el chat: ${error.message}`;
    } finally {
      sendBtn.disabled = false;
    }
  });
}

async function loadCasesHistory() {
  const container = document.getElementById('cases-history-list');
  if (!container) return;

  try {
    const response = await fetch('/api/cases');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();

    container.textContent = '';
    if (!data.cases || data.cases.length === 0) {
      container.appendChild(
        createElement('p', 'muted', 'Aún no hay casos persistidos. Analiza un caso para guardarlo automáticamente.'),
      );
      return;
    }

    for (const c of data.cases) {
      const card = createElement('div', 'mini-card');
      const loadBtn = createElement('button', 'btn-secondary api-test-btn', 'Recuperar caso');
      loadBtn.type = 'button';
      loadBtn.addEventListener('click', () => {
        renderAnalysisResult(c);
        document.getElementById('analysis-output')?.scrollIntoView({ behavior: 'smooth' });
      });

      card.append(
        createElement('h4', '', `${c.id} · ${c.status}`),
        createElement('p', '', c.request?.description || '(solo imagen)'),
        createElement(
          'p',
          '',
          `Mensajes chat: ${(c.messages ?? []).length} · Trazas: ${(c.traces ?? []).length} · Itinerarios: ${(c.savedItineraryIds ?? []).length}`,
        ),
        loadBtn,
      );
      container.appendChild(card);
    }
  } catch (error) {
    container.textContent = `Error cargando historial de casos: ${error.message}`;
  }
}

checkHealth();
loadArchitecture();
loadPromptSpec();
loadKnowledgeSources();
loadToolsCatalog();
loadAgentsSpec();
loadSavedItineraries();
loadCasesHistory();
setupAnalyzeForm();
setupPhase3Tools();
setupChatForm();
