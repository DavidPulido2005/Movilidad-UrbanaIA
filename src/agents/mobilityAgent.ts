import { normalizeAnalysisResult } from '../ai/analyzer.ts';
import { buildMobilityPromptPayload } from '../ai/prompts.ts';
import type { AIProvider } from '../ai/provider.ts';
import type { RouteProfile } from '../tools/geoTool.ts';
import type { AgentTraceEntry, MobilityAnalysisResult } from '../types/domain.ts';

export interface MobilityAgentInput {
  description: string;
  hasImage: boolean;
  imageBase64?: string;
  imageMimeType?: string;
  imageName?: string;
  originQuery?: string;
  destinationQuery?: string;
  locationQuery?: string;
  routeProfile?: RouteProfile;
}

export interface MobilityRoutingPlan {
  gateDecision: 'reject_for_clarification' | 'proceed_to_geo_services';
  consultRag: boolean;
  consultGeoSearch: boolean;
  consultGeoRoute: boolean;
  wantsSaveItinerary: boolean;
  routeProfile: RouteProfile;
  ragQuery: string;
  locationQuery: string;
  originQuery: string;
  destinationQuery: string;
  decisionReason: string;
}

export interface MobilityAgentOutput {
  analysis: MobilityAnalysisResult;
  routingPlan: MobilityRoutingPlan;
  trace: AgentTraceEntry;
}

export const MOBILITY_AGENT_SPEC = {
  id: 'mobility-triage-agent',
  name: 'Agente de Comprensión y Triaje de Movilidad',
  objective:
    'Interpretar la entrada multimodal (texto e imagen), validar suficiencia/coherencia/pertinencia y decidir si el caso amerita activar búsqueda documental/geográfica o detenerse para pedir aclaraciones.',
  inputs: ['Descripción textual del usuario', 'Imagen adjunta opcional', 'Origen/destino/lugar opcional'],
  availableTools: ['Modelo multimodal Gemini (generateStructuredJson)', 'Normalizador y validador de esquema JSON'],
  decisions: [
    'gateDecision: reject_for_clarification vs proceed_to_geo_services',
    'Selección de consultas RAG, búsqueda geográfica o cálculo de ruta',
    'Detección de intención explícita de guardar itinerario',
  ],
  outputs: ['MobilityAnalysisResult', 'MobilityRoutingPlan', 'AgentTraceEntry'],
};

function inferRouteProfile(
  explicitProfile: RouteProfile | undefined,
  preferredModes: string[],
): RouteProfile {
  if (explicitProfile) return explicitProfile;
  const joined = preferredModes.join(' ').toLowerCase();
  if (joined.includes('bicicleta') || joined.includes('cycling')) return 'cycling';
  if (joined.includes('vehiculo') || joined.includes('auto') || joined.includes('carro')) return 'driving';
  return 'foot';
}

export async function runMobilityAgent(
  provider: AIProvider,
  input: MobilityAgentInput,
): Promise<MobilityAgentOutput> {
  const promptPayload = buildMobilityPromptPayload({
    description:
      input.description ||
      '(El usuario no escribió texto; analizar únicamente a partir de la imagen adjunta.)',
    hasImage: input.hasImage,
    imageName: input.imageName,
  });

  const rawJson = await provider.generateStructuredJson<Record<string, unknown>>({
    systemPrompt: promptPayload.systemPrompt,
    userPrompt: promptPayload.userPrompt,
    responseJsonSchema: promptPayload.responseJsonSchema,
    imageBase64: input.imageBase64,
    imageMimeType: input.imageMimeType,
  });

  const analysis = normalizeAnalysisResult(rawJson, input.hasImage);

  const originQuery = input.originQuery?.trim() || '';
  const destinationQuery = input.destinationQuery?.trim() || '';
  const locationQuery = input.locationQuery?.trim() || '';

  const isActionable = !analysis.needsClarification && analysis.validationStatus === 'valid';
  const wantsSaveItinerary = /\b(guardar|guarda|guardame|guárdame|itinerario|agenda|registrar)\b/i.test(
    input.description,
  );

  const consultGeoRoute = isActionable && Boolean(originQuery && destinationQuery);
  const consultGeoSearch = isActionable && !consultGeoRoute && Boolean(locationQuery);
  const consultRag = isActionable;

  const ragQuery = [
    input.description,
    analysis.mobilityProfile.destinationOrService,
    ...analysis.mobilityProfile.accessibilityNeeds,
    ...analysis.nextQueriesForTools,
  ]
    .filter(Boolean)
    .join(' ');

  const routingPlan: MobilityRoutingPlan = {
    gateDecision: isActionable ? 'proceed_to_geo_services' : 'reject_for_clarification',
    consultRag,
    consultGeoSearch,
    consultGeoRoute,
    wantsSaveItinerary,
    routeProfile: inferRouteProfile(input.routeProfile, analysis.mobilityProfile.preferredModes),
    ragQuery,
    locationQuery,
    originQuery,
    destinationQuery,
    decisionReason: isActionable
      ? 'Entrada válida y coherente: se habilita al Agente Geo-Documental para verificar fuentes propias y mapas.'
      : `Entrada clasificada como "${analysis.validationStatus}": se detiene el flujo para solicitar aclaraciones sin consultar servicios externos.`,
  };

  const trace: AgentTraceEntry = {
    timestamp: new Date().toISOString(),
    agent: MOBILITY_AGENT_SPEC.id,
    action: routingPlan.gateDecision,
    toolsUsed: [`${provider.name}:${provider.model}`],
    sourcesUsed: input.hasImage ? ['user_text', 'user_image'] : ['user_text'],
    summary: routingPlan.decisionReason,
  };

  return {
    analysis,
    routingPlan,
    trace,
  };
}
