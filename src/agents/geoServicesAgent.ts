import type { AIProvider } from '../ai/provider.ts';
import { retrieveRelevantChunks, type RetrievedChunk } from '../rag/retriever.ts';
import { GeoService } from '../tools/geoTool.ts';
import {
  executeRegisteredTool,
  getGeminiFunctionDeclarations,
  type ToolRuntimeContext,
} from '../tools/registry.ts';
import type {
  AgentTraceEntry,
  CaseGeoContext,
  ItineraryPayload,
  MobilityAnalysisResult,
  ToolExecutionRecord,
} from '../types/domain.ts';
import type { MobilityRoutingPlan } from './mobilityAgent.ts';

export interface GeoServicesAgentInput {
  description: string;
  hasImage: boolean;
  imageBase64?: string;
  imageMimeType?: string;
  analysis: MobilityAnalysisResult;
  routingPlan: MobilityRoutingPlan;
}

export interface GeoServicesAgentDeps {
  provider: AIProvider;
  geoService: GeoService;
  knowledgeDir?: string;
}

export interface GeoServicesAgentOutput {
  ragSources: RetrievedChunk[];
  geoContext: CaseGeoContext;
  toolExecutions: ToolExecutionRecord[];
  stagedItineraries: Array<{ description: string; payload: ItineraryPayload }>;
  externalGeoDegraded: boolean;
  decisionsMade: string[];
  trace: AgentTraceEntry;
}

export const GEO_SERVICES_AGENT_SPEC = {
  id: 'geo-services-agent',
  name: 'Agente de Servicios Urbanos, RAG y Geolocalización',
  objective:
    'Consultar fuentes documentales propias (RAG), servicios geográficos externos reales (OpenStreetMap) y herramientas seleccionadas para fundamentar rutas y servicios, degradando con gracia si falla un servicio externo.',
  inputs: ['MobilityAnalysisResult', 'MobilityRoutingPlan del Agente 1'],
  availableTools: [
    'query_local_knowledge',
    'search_urban_location',
    'calculate_urban_route',
    'propose_save_itinerary',
  ],
  decisions: [
    'Selección autónoma de herramientas según el caso',
    'Priorización de consulta documental si hay requerimientos de accesibilidad o urgencia alta',
    'Degradación controlada a fuentes locales RAG si OpenStreetMap falla o no responde',
    'Preparación de acción pendiente (sin mutar registros) si el usuario pidió guardar itinerario',
  ],
  outputs: ['ragSources', 'geoContext', 'toolExecutions', 'stagedItineraries', 'AgentTraceEntry'],
};

export async function runGeoServicesAgent(
  input: GeoServicesAgentInput,
  deps: GeoServicesAgentDeps,
): Promise<GeoServicesAgentOutput> {
  const decisionsMade: string[] = [];
  const toolsUsed: string[] = [];
  const toolExecutions: ToolExecutionRecord[] = [];
  const stagedItineraries: Array<{ description: string; payload: ItineraryPayload }> = [];
  const geoContext: CaseGeoContext = {};
  let externalGeoDegraded = false;

  // 1. Decisión documental (RAG): ampliar query si hay accesibilidad o urgencia alta
  let ragSources: RetrievedChunk[] = [];
  if (input.routingPlan.consultRag && input.routingPlan.ragQuery) {
    let effectiveQuery = input.routingPlan.ragQuery;
    if (
      input.analysis.mobilityProfile.accessibilityNeeds.length > 0 ||
      input.analysis.mobilityProfile.urgency === 'alta'
    ) {
      effectiveQuery = `${effectiveQuery} accesibilidad rampa ascensor urgencias 24 horas`;
      decisionsMade.push('Priorizó consulta RAG en accesibilidad y atención prioritaria.');
    }

    ragSources = await retrieveRelevantChunks(effectiveQuery, {
      topK: 4,
      knowledgeDir: deps.knowledgeDir,
    });
    if (ragSources.length > 0) {
      toolsUsed.push('rag-retriever');
    }
  }

  // 2. Decisión geográfica explícita según plan del Agente 1
  if (input.routingPlan.consultGeoRoute) {
    geoContext.route = await deps.geoService.calculateRoute({
      originQuery: input.routingPlan.originQuery,
      destinationQuery: input.routingPlan.destinationQuery,
      profile: input.routingPlan.routeProfile,
    });
    toolsUsed.push(`geo:${geoContext.route.provider}`);
    if (geoContext.route.status === 'error') {
      externalGeoDegraded = true;
      decisionsMade.push(
        `Fallo o vacío en ruta OSM (${geoContext.route.error}); se mantiene respaldo en fuentes propias RAG.`,
      );
    } else {
      decisionsMade.push(
        `Calculó ruta real (${geoContext.route.profile}) de ${geoContext.route.distanceKm} km.`,
      );
    }
  } else if (input.routingPlan.consultGeoSearch) {
    geoContext.search = await deps.geoService.searchLocation(input.routingPlan.locationQuery, 3);
    toolsUsed.push(`geo:${geoContext.search.provider}`);
    if (geoContext.search.status === 'error') {
      externalGeoDegraded = true;
      decisionsMade.push(
        `Fallo en Nominatim (${geoContext.search.error}); se continúa únicamente con fuentes locales.`,
      );
    } else {
      decisionsMade.push(
        `Geocodificó "${input.routingPlan.locationQuery}" con ${geoContext.search.results.length} resultados.`,
      );
    }
  }

  // 3. Selección autónoma de herramientas vía Gemini Function Calling (si el proveedor lo soporta)
  if (deps.provider.runWithTools) {
    const toolCtx: ToolRuntimeContext = {
      knowledgeDir: deps.knowledgeDir,
      geoService: deps.geoService,
      stagedItineraries,
    };

    const toolSystemPrompt = [
      'Eres el Agente de Servicios Urbanos y Geolocalización.',
      'Selecciona las herramientas necesarias para verificar la recomendación:',
      '- Usa query_local_knowledge para consultar documentos propios sobre horarios y accesibilidad.',
      '- Usa search_urban_location o calculate_urban_route si necesitas coordenadas o distancias.',
      '- Usa propose_save_itinerary únicamente si el usuario pidió guardar un recorrido o recomendación.',
    ].join('\n');

    const toolUserPrompt = [
      `Solicitud: """${input.description || '(solo imagen)'}"""`,
      `Resumen preliminar: ${input.analysis.summary}`,
      input.routingPlan.originQuery ? `Origen: ${input.routingPlan.originQuery}` : '',
      input.routingPlan.destinationQuery ? `Destino: ${input.routingPlan.destinationQuery}` : '',
      input.routingPlan.locationQuery ? `Lugar: ${input.routingPlan.locationQuery}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    await deps.provider.runWithTools({
      systemPrompt: toolSystemPrompt,
      userPrompt: toolUserPrompt,
      imageBase64: input.imageBase64,
      imageMimeType: input.imageMimeType,
      functionDeclarations: getGeminiFunctionDeclarations(),
      executeTool: async (name, args) => {
        const runOut = await executeRegisteredTool(name, args, toolCtx);
        toolExecutions.push(runOut.record);
        toolsUsed.push(name);
        if (runOut.record.status === 'error' && (name === 'search_urban_location' || name === 'calculate_urban_route')) {
          externalGeoDegraded = true;
        }
        return runOut.modelResponse;
      },
    });

    if (toolExecutions.length > 0) {
      decisionsMade.push(
        `Ejecutó ${toolExecutions.length} herramientas seleccionadas (${toolExecutions.map((t) => t.toolName).join(', ')}).`,
      );
    }
  }

  const sourcesUsed = Array.from(
    new Set([
      ...ragSources.map((r) => r.source),
      ...toolExecutions.flatMap((t) => t.sourcesUsed),
      ...(geoContext.route?.status === 'ok' ? ['openstreetmap:route'] : []),
      ...(geoContext.search?.status === 'ok' ? ['openstreetmap:nominatim'] : []),
    ]),
  );

  const trace: AgentTraceEntry = {
    timestamp: new Date().toISOString(),
    agent: GEO_SERVICES_AGENT_SPEC.id,
    action: externalGeoDegraded ? 'resolve_with_rag_fallback' : 'resolve_rag_and_geo',
    toolsUsed: Array.from(new Set(toolsUsed)),
    sourcesUsed,
    summary:
      decisionsMade.join(' ') ||
      `RAG=${ragSources.length} fragmentos, herramientas=${toolExecutions.length}.`,
  };

  return {
    ragSources,
    geoContext,
    toolExecutions,
    stagedItineraries,
    externalGeoDegraded,
    decisionsMade,
    trace,
  };
}
