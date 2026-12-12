import { randomUUID } from 'node:crypto';
import {
  InputValidationError,
  normalizeAnalysisResult,
  type AnalyzeCaseDeps,
  type AnalyzeCaseInput,
} from '../ai/analyzer.ts';
import { buildMobilityPromptPayload } from '../ai/prompts.ts';
import type { AIProvider } from '../ai/provider.ts';
import { buildRagContextBlock } from '../rag/retriever.ts';
import { GeoService } from '../tools/geoTool.ts';
import type {
  AgentTraceEntry,
  CaseGeoContext,
  CaseRecord,
  OrchestrationSummary,
} from '../types/domain.ts';
import {
  GEO_SERVICES_AGENT_SPEC,
  runGeoServicesAgent,
} from './geoServicesAgent.ts';
import {
  MOBILITY_AGENT_SPEC,
  runMobilityAgent,
} from './mobilityAgent.ts';

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export const ORCHESTRATOR_SPEC = {
  id: 'mobility-orchestrator',
  name: 'Orquestador Multi-Agente de Movilidad Urbana',
  responsibility:
    'Determina el orden de ejecución y las condiciones de participación de los agentes, transfiere contexto entre ellos y consolida la respuesta final, acciones y trazabilidad.',
  flowRules: [
    '1. Siempre inicia con mobility-triage-agent para validar la entrada multimodal.',
    '2. Si gateDecision === "reject_for_clarification", omite geo-services-agent y devuelve el caso en estado needs_clarification.',
    '3. Si gateDecision === "proceed_to_geo_services", delega a geo-services-agent el análisis RAG, geográfico y de herramientas.',
    '4. Consolida evidencia verificada, prepara acciones pendientes (sin confirmar) y persiste el caso en CaseStore.',
  ],
  agents: [MOBILITY_AGENT_SPEC, GEO_SERVICES_AGENT_SPEC],
};

function normalizeBase64Payload(raw: string): string {
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1);
  }
  return trimmed;
}

function formatGeoContextSummary(geoContext: CaseGeoContext): string {
  const lines: string[] = [];

  if (geoContext.search) {
    if (geoContext.search.status === 'ok' && geoContext.search.results.length > 0) {
      lines.push(`Búsqueda de lugar "${geoContext.search.query}" (Nominatim):`);
      for (const place of geoContext.search.results.slice(0, 3)) {
        lines.push(
          `- ${place.displayName} [lat=${place.lat}, lon=${place.lon}, categoría=${place.category}/${place.type}]`,
        );
      }
    } else if (geoContext.search.error) {
      lines.push(`Nota geográfica: no se pudo consultar Nominatim (${geoContext.search.error}).`);
    }
  }

  if (geoContext.route) {
    if (geoContext.route.status === 'ok') {
      const approxTag = geoContext.route.usedFallbackEstimate ? ' (estimación geodésica)' : '';
      lines.push(
        `Ruta (${geoContext.route.profile}) de "${geoContext.route.origin?.displayName}" a "${geoContext.route.destination?.displayName}": ${geoContext.route.distanceKm} km, ~${geoContext.route.durationMinutes} min${approxTag}.`,
      );
    } else if (geoContext.route.error) {
      lines.push(`Nota de ruta: ${geoContext.route.error}`);
    }
  }

  return lines.join('\n');
}

export async function orchestrateCase(
  provider: AIProvider,
  input: AnalyzeCaseInput,
  deps: AnalyzeCaseDeps = {},
): Promise<CaseRecord> {
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  const hasImage = Boolean(input.imageBase64 && input.imageBase64.trim().length > 0);
  const locationQuery = input.locationQuery?.trim() || '';
  const originQuery = input.originQuery?.trim() || '';
  const destinationQuery = input.destinationQuery?.trim() || '';

  if (!description && !hasImage && !(originQuery && destinationQuery) && !locationQuery) {
    throw new InputValidationError(
      'Debes ingresar una descripción textual, adjuntar una imagen o indicar ubicaciones de origen/destino.',
    );
  }

  let cleanBase64: string | undefined;
  let imageMimeType: string | undefined;
  if (hasImage) {
    imageMimeType = input.imageMimeType?.trim().toLowerCase();
    if (!imageMimeType || !ALLOWED_IMAGE_MIME_TYPES.has(imageMimeType)) {
      throw new InputValidationError(
        'Formato de imagen no soportado. Usa JPEG, PNG, WEBP o GIF.',
      );
    }
    cleanBase64 = normalizeBase64Payload(input.imageBase64!);
  }

  // Paso 1: Agente 1 (Comprensión y Triaje)
  const agent1 = await runMobilityAgent(provider, {
    description,
    hasImage,
    imageBase64: cleanBase64,
    imageMimeType,
    imageName: input.imageName,
    originQuery,
    destinationQuery,
    locationQuery,
    routeProfile: input.routeProfile,
  });

  const traces: AgentTraceEntry[] = [agent1.trace];

  // Bifurcación condicional 1: Si requiere aclaración, se omite al Agente 2
  if (agent1.routingPlan.gateDecision === 'reject_for_clarification') {
    const orchestration: OrchestrationSummary = {
      flow: 'clarification_short_circuit',
      executedAgents: [MOBILITY_AGENT_SPEC.id],
      skippedAgents: [GEO_SERVICES_AGENT_SPEC.id],
      decisions: [
        {
          agent: MOBILITY_AGENT_SPEC.id,
          executed: true,
          decision: 'reject_for_clarification',
          reason: agent1.routingPlan.decisionReason,
          toolsUsed: agent1.trace.toolsUsed,
        },
        {
          agent: GEO_SERVICES_AGENT_SPEC.id,
          executed: false,
          decision: 'skipped',
          reason: 'Omitido por el orquestador: la entrada no superó la validación de triaje.',
          toolsUsed: [],
        },
      ],
    };

    traces.push({
      timestamp: new Date().toISOString(),
      agent: ORCHESTRATOR_SPEC.id,
      action: 'short_circuit_clarification',
      toolsUsed: [],
      sourcesUsed: agent1.trace.sourcesUsed,
      summary: `Orquestador omitió ${GEO_SERVICES_AGENT_SPEC.id} porque la entrada es "${agent1.analysis.validationStatus}".`,
    });

    const record: CaseRecord = {
      id: `case-${randomUUID().slice(0, 8)}`,
      status: 'needs_clarification',
      request: {
        id: `req-${randomUUID().slice(0, 8)}`,
        description,
        imageName: hasImage ? input.imageName || 'imagen-adjunta' : undefined,
        locationQuery: locationQuery || undefined,
        originQuery: originQuery || undefined,
        destinationQuery: destinationQuery || undefined,
        createdAt: new Date().toISOString(),
      },
      analysis: agent1.analysis,
      orchestration,
      traces,
    };

    if (deps.store) {
      deps.store.saveCase(record);
    }
    return record;
  }

  // Paso 2: Agente 2 (Servicios Urbanos, RAG y Geolocalización)
  const geoService = deps.geoService ?? new GeoService();
  const agent2 = await runGeoServicesAgent(
    {
      description,
      hasImage,
      imageBase64: cleanBase64,
      imageMimeType,
      analysis: agent1.analysis,
      routingPlan: agent1.routingPlan,
    },
    {
      provider,
      geoService,
      knowledgeDir: deps.knowledgeDir,
    },
  );
  traces.push(agent2.trace);

  // Paso 3: Síntesis final fundamentada con la evidencia reunida por Agente 2
  const geoContextSummary = formatGeoContextSummary(agent2.geoContext);
  const toolResultsSummary =
    agent2.toolExecutions.length > 0
      ? agent2.toolExecutions
          .map(
            (exec) =>
              `- ${exec.toolName} (${exec.status}): ${exec.summary} -> ${JSON.stringify(exec.output)}`,
          )
          .join('\n')
      : '';

  const hasNewEvidence =
    agent2.ragSources.length > 0 ||
    Boolean(geoContextSummary) ||
    agent2.toolExecutions.length > 0;

  let finalAnalysis = agent1.analysis;
  if (hasNewEvidence) {
    const synthesisPrompt = buildMobilityPromptPayload({
      description:
        description ||
        (originQuery && destinationQuery
          ? `Calcular recorrido desde "${originQuery}" hasta "${destinationQuery}".`
          : '(El usuario no escribió texto; analizar únicamente a partir de la imagen adjunta.)'),
      hasImage,
      imageName: input.imageName,
      originQuery: originQuery || undefined,
      destinationQuery: destinationQuery || undefined,
      locationQuery: locationQuery || undefined,
      routeProfile: input.routeProfile,
      ragContext: buildRagContextBlock(agent2.ragSources),
      geoContextSummary: geoContextSummary || undefined,
      toolResultsSummary: toolResultsSummary || undefined,
    });

    const synthesizedRaw = await provider.generateStructuredJson<Record<string, unknown>>({
      systemPrompt: synthesisPrompt.systemPrompt,
      userPrompt: synthesisPrompt.userPrompt,
      responseJsonSchema: synthesisPrompt.responseJsonSchema,
      imageBase64: cleanBase64,
      imageMimeType,
    });
    finalAnalysis = normalizeAnalysisResult(synthesizedRaw, hasImage);
  }

  const recoveredSources = agent2.ragSources.map((chunk) => chunk.source);
  const toolSources = agent2.toolExecutions.flatMap((exec) => exec.sourcesUsed);
  if (
    finalAnalysis.sourcesCited.length === 0 &&
    (recoveredSources.length > 0 || toolSources.length > 0) &&
    finalAnalysis.validationStatus === 'valid'
  ) {
    finalAnalysis.sourcesCited = Array.from(new Set([...recoveredSources, ...toolSources]));
  }

  const orchestration: OrchestrationSummary = {
    flow: 'full_multi_agent',
    executedAgents: [MOBILITY_AGENT_SPEC.id, GEO_SERVICES_AGENT_SPEC.id],
    skippedAgents: [],
    decisions: [
      {
        agent: MOBILITY_AGENT_SPEC.id,
        executed: true,
        decision: agent1.routingPlan.gateDecision,
        reason: agent1.routingPlan.decisionReason,
        toolsUsed: agent1.trace.toolsUsed,
      },
      {
        agent: GEO_SERVICES_AGENT_SPEC.id,
        executed: true,
        decision: agent2.externalGeoDegraded ? 'resolve_with_rag_fallback' : 'resolve_rag_and_geo',
        reason: agent2.decisionsMade.join(' ') || 'Consultó RAG y servicios geográficos.',
        toolsUsed: agent2.trace.toolsUsed,
      },
    ],
  };

  traces.push({
    timestamp: new Date().toISOString(),
    agent: ORCHESTRATOR_SPEC.id,
    action: 'consolidate_multi_agent_case',
    toolsUsed: Array.from(new Set([...agent1.trace.toolsUsed, ...agent2.trace.toolsUsed])),
    sourcesUsed: Array.from(new Set([...agent1.trace.sourcesUsed, ...agent2.trace.sourcesUsed])),
    summary: `Orquestación completada con 2 agentes. RAG=${agent2.ragSources.length}, herramientas=${agent2.toolExecutions.length}, degradaciónGeo=${agent2.externalGeoDegraded}.`,
  });

  const record: CaseRecord = {
    id: `case-${randomUUID().slice(0, 8)}`,
    status: finalAnalysis.needsClarification ? 'needs_clarification' : 'analyzed',
    request: {
      id: `req-${randomUUID().slice(0, 8)}`,
      description,
      imageName: hasImage ? input.imageName || 'imagen-adjunta' : undefined,
      locationQuery: locationQuery || undefined,
      originQuery: originQuery || undefined,
      destinationQuery: destinationQuery || undefined,
      createdAt: new Date().toISOString(),
    },
    analysis: finalAnalysis,
    ragSources: agent2.ragSources,
    geoContext: Object.keys(agent2.geoContext).length > 0 ? agent2.geoContext : undefined,
    toolExecutions: agent2.toolExecutions.length > 0 ? agent2.toolExecutions : undefined,
    orchestration,
    traces,
  };

  if (deps.store) {
    deps.store.saveCase(record);
    for (const staged of agent2.stagedItineraries) {
      deps.store.createPendingSaveItineraryAction({
        caseId: record.id,
        description: staged.description,
        payload: staged.payload,
      });
    }
  }

  return record;
}
