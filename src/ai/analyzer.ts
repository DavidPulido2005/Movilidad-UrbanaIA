import { randomUUID } from 'node:crypto';
import type { CaseStore } from '../memory/store.ts';
import { buildRagContextBlock, retrieveRelevantChunks } from '../rag/retriever.ts';
import { GeoService, type RouteProfile } from '../tools/geoTool.ts';
import {
  executeRegisteredTool,
  getGeminiFunctionDeclarations,
  type ToolRuntimeContext,
} from '../tools/registry.ts';
import type {
  CaseGeoContext,
  CaseRecord,
  MobilityAnalysisResult,
  ServiceCategory,
  TextImageAlignment,
  ToolExecutionRecord,
  UrgencyLevel,
  ValidationStatus,
} from '../types/domain.ts';
import { buildMobilityPromptPayload } from './prompts.ts';
import type { AIProvider } from './provider.ts';

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const VALIDATION_STATUSES = new Set<ValidationStatus>([
  'valid',
  'insufficient',
  'contradictory',
  'out_of_domain',
]);

const SERVICE_CATEGORIES = new Set<ServiceCategory>([
  'transporte',
  'salud',
  'tramites',
  'accesibilidad',
  'comercio',
  'otro',
]);

const URGENCY_LEVELS = new Set<UrgencyLevel>(['baja', 'media', 'alta']);

const TEXT_IMAGE_ALIGNMENTS = new Set<TextImageAlignment>([
  'consistent',
  'contradictory',
  'unrelated',
  'not_applicable',
]);

export class InputValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InputValidationError';
  }
}

export interface AnalyzeCaseInput {
  description?: string;
  imageBase64?: string;
  imageMimeType?: string;
  imageName?: string;
  locationQuery?: string;
  originQuery?: string;
  destinationQuery?: string;
  routeProfile?: RouteProfile;
}

export interface AnalyzeCaseDeps {
  knowledgeDir?: string;
  geoService?: GeoService;
  store?: CaseStore;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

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

export function normalizeAnalysisResult(
  raw: Record<string, unknown>,
  hasImage: boolean,
): MobilityAnalysisResult {
  const rawStatus = asString(raw.validationStatus, 'insufficient') as ValidationStatus;
  const validationStatus: ValidationStatus = VALIDATION_STATUSES.has(rawStatus)
    ? rawStatus
    : 'insufficient';

  const needsClarification =
    validationStatus !== 'valid' || Boolean(raw.needsClarification);

  const profileRaw = (raw.mobilityProfile && typeof raw.mobilityProfile === 'object'
    ? raw.mobilityProfile
    : {}) as Record<string, unknown>;

  const rawCategory = asString(profileRaw.serviceCategory, 'otro') as ServiceCategory;
  const rawUrgency = asString(profileRaw.urgency, 'media') as UrgencyLevel;

  const visualRaw = (raw.visualFindings && typeof raw.visualFindings === 'object'
    ? raw.visualFindings
    : {}) as Record<string, unknown>;

  const rawAlignment = asString(
    visualRaw.textImageAlignment,
    hasImage ? 'consistent' : 'not_applicable',
  ) as TextImageAlignment;

  const recsRaw = Array.isArray(raw.preliminaryRecommendations)
    ? raw.preliminaryRecommendations
    : [];

  const preliminaryRecommendations = recsRaw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      title: asString(item.title, 'Alternativa sugerida'),
      rationale: asString(item.rationale),
      suggestedMode: asString(item.suggestedMode, 'por_definir'),
      requiresExternalVerification:
        typeof item.requiresExternalVerification === 'boolean'
          ? item.requiresExternalVerification
          : true,
    }));

  return {
    validationStatus,
    needsClarification,
    issues: asStringArray(raw.issues),
    clarificationQuestions: asStringArray(raw.clarificationQuestions),
    summary: asString(raw.summary, 'Análisis generado sin resumen textual.'),
    mobilityProfile: {
      originHint: asString(profileRaw.originHint),
      destinationOrService: asString(profileRaw.destinationOrService),
      serviceCategory: SERVICE_CATEGORIES.has(rawCategory) ? rawCategory : 'otro',
      preferredModes: asStringArray(profileRaw.preferredModes),
      accessibilityNeeds: asStringArray(profileRaw.accessibilityNeeds),
      constraints: asStringArray(profileRaw.constraints),
      urgency: URGENCY_LEVELS.has(rawUrgency) ? rawUrgency : 'media',
    },
    visualFindings: {
      imageProvided: hasImage,
      detectedElements: hasImage ? asStringArray(visualRaw.detectedElements) : [],
      urbanContext: hasImage ? asString(visualRaw.urbanContext) : '',
      textImageAlignment: hasImage
        ? TEXT_IMAGE_ALIGNMENTS.has(rawAlignment) && rawAlignment !== 'not_applicable'
          ? rawAlignment
          : 'consistent'
        : 'not_applicable',
      visualNotes: hasImage ? asString(visualRaw.visualNotes) : '',
    },
    preliminaryRecommendations,
    nextQueriesForTools: asStringArray(raw.nextQueriesForTools),
    sourcesCited: asStringArray(raw.sourcesCited),
  };
}

export async function analyzeMobilityInput(
  provider: AIProvider,
  input: AnalyzeCaseInput,
  deps: AnalyzeCaseDeps = {},
): Promise<CaseRecord> {
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  const hasImage = Boolean(input.imageBase64 && input.imageBase64.trim().length > 0);
  const locationQuery = asString(input.locationQuery);
  const originQuery = asString(input.originQuery);
  const destinationQuery = asString(input.destinationQuery);

  if (!description && !hasImage) {
    throw new InputValidationError(
      'Debes ingresar una descripción textual o adjuntar una imagen relacionada con el caso.',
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

  const ragQuery = [description, locationQuery, originQuery, destinationQuery]
    .filter(Boolean)
    .join(' ');
  const ragSources = ragQuery
    ? await retrieveRelevantChunks(ragQuery, { topK: 4, knowledgeDir: deps.knowledgeDir })
    : [];
  const ragContext = buildRagContextBlock(ragSources);

  const geoContext: CaseGeoContext = {};
  const toolsUsed = [`${provider.name}:${provider.model}`];
  if (ragSources.length > 0) {
    toolsUsed.push('rag-retriever');
  }

  const geoService = deps.geoService ?? new GeoService();
  if (deps.geoService) {
    if (originQuery && destinationQuery) {
      geoContext.route = await geoService.calculateRoute({
        originQuery,
        destinationQuery,
        profile: input.routeProfile ?? 'foot',
      });
      toolsUsed.push(`geo:${geoContext.route.provider}`);
    } else if (locationQuery) {
      geoContext.search = await geoService.searchLocation(locationQuery, 3);
      toolsUsed.push(`geo:${geoContext.search.provider}`);
    }
  }

  const geoContextSummary = formatGeoContextSummary(geoContext);

  const toolExecutions: ToolExecutionRecord[] = [];
  const stagedItineraries: ToolRuntimeContext['stagedItineraries'] = [];
  let toolResultsSummary = '';

  if (provider.runWithTools) {
    const toolCtx: ToolRuntimeContext = {
      knowledgeDir: deps.knowledgeDir,
      geoService,
      stagedItineraries,
    };

    const toolSystemPrompt = [
      'Eres un coordinador de herramientas de movilidad urbana.',
      'Antes de responder al usuario, decide qué herramientas necesitas invocar según el caso:',
      '- Usa query_local_knowledge si necesitas verificar servicios urbanos, horarios o guías de accesibilidad locales.',
      '- Usa search_urban_location o calculate_urban_route si el caso menciona ubicaciones, direcciones, distancias o rutas específicas.',
      '- Usa propose_save_itinerary únicamente si el usuario pidió guardar un recorrido/recomendación (nunca modifica registros sin confirmación).',
      '- Si la entrada es claramente insuficiente, contradictoria o ajena al dominio urbano, NO llames herramientas y responde brevemente.',
    ].join('\n');

    const toolUserPrompt = [
      `Solicitud del usuario: """${description || '(solo imagen)'}"""`,
      originQuery ? `Origen indicado: ${originQuery}` : '',
      destinationQuery ? `Destino indicado: ${destinationQuery}` : '',
      locationQuery ? `Lugar indicado: ${locationQuery}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const toolLoop = await provider.runWithTools({
      systemPrompt: toolSystemPrompt,
      userPrompt: toolUserPrompt,
      imageBase64: cleanBase64,
      imageMimeType,
      functionDeclarations: getGeminiFunctionDeclarations(),
      executeTool: async (name, args) => {
        const runOut = await executeRegisteredTool(name, args, toolCtx);
        toolExecutions.push(runOut.record);
        toolsUsed.push(name);
        return runOut.modelResponse;
      },
    });

    if (toolLoop.toolCalls.length > 0) {
      toolResultsSummary = toolExecutions
        .map((exec) => `- ${exec.toolName} (${exec.status}): ${exec.summary} -> ${JSON.stringify(exec.output)}`)
        .join('\n');
    }
  }

  const promptPayload = buildMobilityPromptPayload({
    description:
      description ||
      '(El usuario no escribió texto; analizar únicamente a partir de la imagen adjunta.)',
    hasImage,
    imageName: input.imageName,
    ragContext,
    geoContextSummary: geoContextSummary || undefined,
    toolResultsSummary: toolResultsSummary || undefined,
  });

  const rawJson = await provider.generateStructuredJson<Record<string, unknown>>({
    systemPrompt: promptPayload.systemPrompt,
    userPrompt: promptPayload.userPrompt,
    responseJsonSchema: promptPayload.responseJsonSchema,
    imageBase64: cleanBase64,
    imageMimeType,
  });

  const analysis = normalizeAnalysisResult(rawJson, hasImage);

  const recoveredSources = ragSources.map((chunk) => chunk.source);
  const toolSources = toolExecutions.flatMap((exec) => exec.sourcesUsed);
  const sourcesUsed = Array.from(
    new Set([
      ...(hasImage ? ['user_text', 'user_image'] : ['user_text']),
      ...recoveredSources,
      ...toolSources,
      ...(geoContext.route?.status === 'ok' ? ['openstreetmap:route'] : []),
      ...(geoContext.search?.status === 'ok' ? ['openstreetmap:nominatim'] : []),
    ]),
  );

  if (
    analysis.sourcesCited.length === 0 &&
    (recoveredSources.length > 0 || toolSources.length > 0) &&
    analysis.validationStatus === 'valid'
  ) {
    analysis.sourcesCited = Array.from(new Set([...recoveredSources, ...toolSources]));
  }

  const record: CaseRecord = {
    id: `case-${randomUUID().slice(0, 8)}`,
    status: analysis.needsClarification ? 'needs_clarification' : 'analyzed',
    request: {
      id: `req-${randomUUID().slice(0, 8)}`,
      description,
      imageName: hasImage ? input.imageName || 'imagen-adjunta' : undefined,
      locationQuery: locationQuery || undefined,
      originQuery: originQuery || undefined,
      destinationQuery: destinationQuery || undefined,
      createdAt: new Date().toISOString(),
    },
    analysis,
    ragSources,
    geoContext: Object.keys(geoContext).length > 0 ? geoContext : undefined,
    toolExecutions: toolExecutions.length > 0 ? toolExecutions : undefined,
    traces: [
      {
        timestamp: new Date().toISOString(),
        agent: 'tool-augmented-analyzer-phase4',
        action: 'analyze_and_select_tools',
        toolsUsed: Array.from(new Set(toolsUsed)),
        sourcesUsed,
        summary: `Validación=${analysis.validationStatus}, RAG=${ragSources.length}, herramientas=${toolExecutions.length}, aclaración=${analysis.needsClarification}`,
      },
    ],
  };

  if (deps.store) {
    deps.store.saveCase(record);
    for (const staged of stagedItineraries) {
      deps.store.createPendingSaveItineraryAction({
        caseId: record.id,
        description: staged.description,
        payload: staged.payload,
      });
    }
  }

  return record;
}
