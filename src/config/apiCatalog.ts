export type HttpMethod = 'GET' | 'POST';

export type ApiOperationType =
  | 'Consulta (GET)'
  | 'Análisis IA (POST)'
  | 'Carga / Indexación (POST)'
  | 'Guardado / Acción (POST + Confirmación)'
  | 'Chat contextual (POST)';

export interface ApiEndpointDoc {
  method: HttpMethod;
  path: string;
  operationType: ApiOperationType;
  phase: string;
  modifiesState: boolean;
  requiresConfirmation: boolean;
  description: string;
  requestExample?: string;
  responseSummary: string;
}

export function getApiCatalog(): {
  internalEndpoints: ApiEndpointDoc[];
  externalApis: Array<{
    name: string;
    purpose: string;
    auth: string;
    usageLimit: string;
  }>;
} {
  return {
    internalEndpoints: [
      {
        method: 'GET',
        path: '/api/health',
        operationType: 'Consulta (GET)',
        phase: 'Fase 1-5',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Verifica estado del servidor, proveedor de IA configurado y fases habilitadas.',
        responseSummary: '{ ok, service, aiProvider, aiModel, aiConfigured, geoProvider, phasesReady }',
      },
      {
        method: 'GET',
        path: '/api/architecture',
        operationType: 'Consulta (GET)',
        phase: 'Fase 1',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Devuelve el alcance, perfiles de usuario y estado real de las 8 capas de arquitectura.',
        responseSummary: '{ phase, title, scope, users, components }',
      },
      {
        method: 'GET',
        path: '/api/endpoints',
        operationType: 'Consulta (GET)',
        phase: 'Fase 5',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Lista este catálogo real de APIs internas y externas del sistema.',
        responseSummary: '{ internalEndpoints, externalApis }',
      },
      {
        method: 'GET',
        path: '/api/prompts',
        operationType: 'Consulta (GET)',
        phase: 'Fase 2',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Expone la especificación de prompts (instrucciones, contexto, restricciones y esquema JSON).',
        responseSummary: '{ id, instructions, context, constraints, outputFormatDescription, responseJsonSchema }',
      },
      {
        method: 'POST',
        path: '/api/cases/analyze',
        operationType: 'Análisis IA (POST)',
        phase: 'Fases 2-4',
        modifiesState: true,
        requiresConfirmation: false,
        description:
          'Analiza texto + imagen opcional con Gemini, recupera fragmentos RAG, consulta OpenStreetMap y ejecuta herramientas seleccionadas por el modelo.',
        requestExample:
          '{ "description": "...", "originQuery": "...", "destinationQuery": "...", "routeProfile": "foot", "imageBase64": "..." }',
        responseSummary: '{ id, status, request, analysis, ragSources, geoContext, toolExecutions, pendingActions, traces }',
      },
      {
        method: 'GET',
        path: '/api/cases',
        operationType: 'Consulta (GET)',
        phase: 'Fase 4',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Lista todos los casos registrados en la sesión actual.',
        responseSummary: '{ cases: CaseRecord[] }',
      },
      {
        method: 'GET',
        path: '/api/cases/:id',
        operationType: 'Consulta (GET)',
        phase: 'Fase 4',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Obtiene el detalle completo de un caso por ID (análisis, acciones, chat y trazas).',
        responseSummary: 'CaseRecord',
      },
      {
        method: 'GET',
        path: '/api/cases/:id/traces',
        operationType: 'Consulta (GET)',
        phase: 'Fase 7',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Devuelve el registro de trazabilidad (agentes, herramientas, fuentes y resultados) del caso.',
        responseSummary: '{ caseId, traces: AgentTraceEntry[] }',
      },
      {
        method: 'GET',
        path: '/api/cases/:id/chat',
        operationType: 'Consulta (GET)',
        phase: 'Fase 5',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Recupera el historial de mensajes del chat contextual asociado a un caso.',
        responseSummary: '{ caseId, messages: ChatMessageRecord[] }',
      },
      {
        method: 'POST',
        path: '/api/cases/:id/chat',
        operationType: 'Chat contextual (POST)',
        phase: 'Fase 5',
        modifiesState: true,
        requiresConfirmation: false,
        description:
          'Envía una pregunta de seguimiento al caso usando historial, datos del caso, RAG y herramientas sin inventar hechos no verificados.',
        requestExample: '{ "message": "¿El Hospital General atiende después de las 10 p.m.?" }',
        responseSummary: '{ caseId, userMessage, assistantMessage, newPendingActions, trace }',
      },
      {
        method: 'GET',
        path: '/api/knowledge',
        operationType: 'Consulta (GET)',
        phase: 'Fase 3',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Lista los documentos propios disponibles en la base de conocimiento (CSV, TXT, PDF).',
        responseSummary: '{ sources: KnowledgeSourceInfo[] }',
      },
      {
        method: 'POST',
        path: '/api/knowledge/upload',
        operationType: 'Carga / Indexación (POST)',
        phase: 'Fase 3',
        modifiesState: true,
        requiresConfirmation: false,
        description: 'Carga e indexa un documento propio (.pdf, .txt o .csv) para consultas RAG.',
        requestExample: '{ "filename": "normativa.txt", "contentBase64": "..." }',
        responseSummary: '{ ok, document: KnowledgeSourceInfo }',
      },
      {
        method: 'GET',
        path: '/api/knowledge/search',
        operationType: 'Consulta (GET)',
        phase: 'Fase 3',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Ejecuta búsqueda RAG TF-IDF sobre los documentos propios y devuelve fragmentos con fuente.',
        requestExample: '?q=silla+de+ruedas+rampa&topK=4',
        responseSummary: '{ query, sources, matches }',
      },
      {
        method: 'GET',
        path: '/api/geo/search',
        operationType: 'Consulta (GET)',
        phase: 'Fase 3',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Geocodifica y busca puntos de interés en OpenStreetMap (Nominatim).',
        requestExample: '?q=Hospital+San+Jose+Bogota&limit=5',
        responseSummary: '{ status, provider, query, results, attribution }',
      },
      {
        method: 'GET',
        path: '/api/geo/reverse',
        operationType: 'Consulta (GET)',
        phase: 'Fase 3',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Convierte coordenadas del dispositivo (lat, lon) en dirección legible vía OpenStreetMap Nominatim.',
        requestExample: '?lat=4.6097&lon=-74.0817',
        responseSummary: '{ status, provider, place, attribution }',
      },
      {
        method: 'GET',
        path: '/api/geo/ip',
        operationType: 'Consulta (GET)',
        phase: 'Fase 3',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Respaldo de ubicación aproximada por IP pública cuando el navegador no entrega GPS/Wi-Fi.',
        responseSummary: '{ status, provider, approximate, place, attribution }',
      },
      {
        method: 'POST',
        path: '/api/geo/route',
        operationType: 'Consulta (GET)',
        phase: 'Fase 3',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Calcula distancia y tiempo de ruta entre origen y destino (Nominatim + OSRM / fallback Haversine).',
        requestExample: '{ "originQuery": "Plaza de Bolívar", "destinationQuery": "Hospital San Ignacio", "profile": "foot" }',
        responseSummary: '{ status, provider, profile, distanceKm, durationMinutes, usedFallbackEstimate }',
      },
      {
        method: 'GET',
        path: '/api/tools',
        operationType: 'Consulta (GET)',
        phase: 'Fase 4',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Lista las herramientas registradas que los agentes/modelo pueden seleccionar.',
        responseSummary: '{ tools: RegisteredToolSpec[] }',
      },
      {
        method: 'GET',
        path: '/api/agents',
        operationType: 'Consulta (GET)',
        phase: 'Fase 6',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Expone el orquestador y los agentes especializados (objetivos, entradas, herramientas y decisiones).',
        responseSummary: '{ id, name, responsibility, flowRules, agents }',
      },
      {
        method: 'POST',
        path: '/api/cases/:id/actions/save-itinerary',
        operationType: 'Guardado / Acción (POST + Confirmación)',
        phase: 'Fase 4',
        modifiesState: false,
        requiresConfirmation: true,
        description:
          'Prepara una acción de guardado de itinerario en estado pending_confirmation (no modifica registros hasta confirmar).',
        requestExample: '{ "title": "Ruta accesible", "origin": "...", "destination": "..." }',
        responseSummary: '{ executed: false, requiresConfirmation: true, status: "pending_confirmation", action }',
      },
      {
        method: 'POST',
        path: '/api/actions/:actionId/confirm',
        operationType: 'Guardado / Acción (POST + Confirmación)',
        phase: 'Fase 4',
        modifiesState: true,
        requiresConfirmation: true,
        description:
          'Confirma (confirm: true) o cancela (confirm: false) una acción pendiente; al confirmar guarda efectivamente el itinerario.',
        requestExample: '{ "confirm": true }',
        responseSummary: '{ executed, status, message, action, itinerary? }',
      },
      {
        method: 'GET',
        path: '/api/itineraries',
        operationType: 'Consulta (GET)',
        phase: 'Fase 4',
        modifiesState: false,
        requiresConfirmation: false,
        description: 'Consulta los itinerarios efectivamente guardados tras confirmación del usuario.',
        responseSummary: '{ itineraries: SavedItineraryRecord[] }',
      },
    ],
    externalApis: [
      {
        name: 'Google Gemini API (@google/genai)',
        purpose: 'Análisis multimodal (texto + imagen), JSON estructurado, selección de herramientas y chat contextual.',
        auth: 'GEMINI_API_KEY en .env (modelo actual: gemini-3.5-flash-lite)',
        usageLimit: 'Sujeto a cuota de tu cuenta en Google AI Studio',
      },
      {
        name: 'OpenStreetMap Nominatim',
        purpose: 'Geocodificación de direcciones y búsqueda de lugares/servicios urbanos.',
        auth: 'Sin API key (requiere User-Agent identificable)',
        usageLimit: 'Máximo 1 solicitud/segundo (controlado con rate-limiter y caché en GeoService)',
      },
      {
        name: 'OSRM Public Router (con fallback Haversine)',
        purpose: 'Cálculo de distancia y duración de ruta a pie, bicicleta o vehículo.',
        auth: 'Sin API key (servidor público de demostración)',
        usageLimit: 'Uso moderado; si falla o hay timeout, el backend aplica cálculo geodésico Haversine',
      },
    ],
  };
}
