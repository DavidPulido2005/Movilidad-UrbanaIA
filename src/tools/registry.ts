import { randomUUID } from 'node:crypto';
import type { FunctionDeclaration } from '@google/genai';
import type { ItineraryPayload, ToolExecutionRecord } from '../types/domain.ts';
import { GeoService, type RouteProfile } from './geoTool.ts';
import { queryLocalKnowledge } from './knowledgeTool.ts';

export interface RegisteredToolSpec {
  name: string;
  category: 'knowledge' | 'geo' | 'internal_action';
  requiresConfirmation: boolean;
  description: string;
  parametersJsonSchema: Record<string, unknown>;
}

export interface ToolRuntimeContext {
  knowledgeDir?: string;
  geoService: GeoService;
  stagedItineraries: Array<{ description: string; payload: ItineraryPayload }>;
}

export interface ToolRunOutput {
  record: ToolExecutionRecord;
  modelResponse: Record<string, unknown>;
}

export const REGISTERED_TOOLS: RegisteredToolSpec[] = [
  {
    name: 'query_local_knowledge',
    category: 'knowledge',
    requiresConfirmation: false,
    description:
      'Consulta la base de conocimiento propia y documentos cargados (CSV, TXT, PDF) sobre servicios urbanos, horarios, accesibilidad y lineamientos locales.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Términos clave de búsqueda sobre servicios urbanos, accesibilidad o rutas locales.',
        },
        topK: {
          type: 'integer',
          description: 'Número máximo de fragmentos a recuperar (1 a 6).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_urban_location',
    category: 'geo',
    requiresConfirmation: false,
    description:
      'Consulta el servicio geográfico externo OpenStreetMap (Nominatim) para obtener coordenadas, dirección exacta y enlace de mapa de un lugar o servicio urbano.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Nombre del lugar, dirección o servicio con ciudad/país (ej. "Hospital San José, Bogotá").',
        },
        limit: {
          type: 'integer',
          description: 'Cantidad máxima de resultados (1 a 5).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'calculate_urban_route',
    category: 'geo',
    requiresConfirmation: false,
    description:
      'Calcula distancia real y tiempo estimado entre un origen y un destino usando OpenStreetMap (Nominatim + OSRM con fallback geodésico).',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        originQuery: {
          type: 'string',
          description: 'Lugar o dirección de origen.',
        },
        destinationQuery: {
          type: 'string',
          description: 'Lugar o dirección de destino.',
        },
        profile: {
          type: 'string',
          enum: ['foot', 'cycling', 'driving'],
          description: 'Modo de desplazamiento: foot (a pie), cycling (bicicleta) o driving (vehículo).',
        },
      },
      required: ['originQuery', 'destinationQuery'],
    },
  },
  {
    name: 'propose_save_itinerary',
    category: 'internal_action',
    requiresConfirmation: true,
    description:
      'Prepara el guardado de una recomendación, recorrido o itinerario en el registro del caso. Requiere confirmación explícita del usuario antes de modificar registros.',
    parametersJsonSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Título corto del itinerario o recomendación.',
        },
        origin: {
          type: 'string',
          description: 'Punto de origen del recorrido.',
        },
        destination: {
          type: 'string',
          description: 'Servicio o destino final.',
        },
        recommendedMode: {
          type: 'string',
          description: 'Modo de desplazamiento recomendado.',
        },
        notes: {
          type: 'string',
          description: 'Detalles relevantes (accesibilidad, horarios, distancia o precauciones).',
        },
        sources: {
          type: 'array',
          items: { type: 'string' },
          description: 'Fuentes documentales o geográficas que respaldan el itinerario.',
        },
      },
      required: ['title', 'origin', 'destination', 'recommendedMode', 'notes'],
    },
  },
];

export function getGeminiFunctionDeclarations(
  allowedNames?: string[],
): FunctionDeclaration[] {
  const filterSet = allowedNames ? new Set(allowedNames) : null;
  return REGISTERED_TOOLS.filter((tool) => !filterSet || filterSet.has(tool.name)).map(
    (tool) => ({
      name: tool.name,
      description: tool.description,
      parametersJsonSchema: tool.parametersJsonSchema,
    }),
  );
}

export async function executeRegisteredTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: ToolRuntimeContext,
): Promise<ToolRunOutput> {
  const executedAt = new Date().toISOString();
  const id = `tool-${randomUUID().slice(0, 8)}`;

  if (toolName === 'query_local_knowledge') {
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    const topK = typeof args.topK === 'number' ? Math.min(Math.max(args.topK, 1), 6) : 4;
    if (!query) {
      return {
        record: {
          id,
          toolName,
          args,
          status: 'error',
          summary: 'Consulta RAG vacía.',
          sourcesUsed: [],
          output: { error: 'El parámetro query es obligatorio.' },
          executedAt,
        },
        modelResponse: { error: 'El parámetro query es obligatorio.' },
      };
    }

    const result = await queryLocalKnowledge(query, { topK, knowledgeDir: ctx.knowledgeDir });
    return {
      record: {
        id,
        toolName,
        args: { query, topK },
        status: 'ok',
        summary: `Recuperados ${result.matches.length} fragmentos de ${result.sources.length} fuentes propias.`,
        sourcesUsed: result.sources,
        output: result,
        executedAt,
      },
      modelResponse: {
        sources: result.sources,
        matches: result.matches.map((m) => ({
          source: m.source,
          score: m.score,
          content: m.content,
        })),
      },
    };
  }

  if (toolName === 'search_urban_location') {
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    const limit = typeof args.limit === 'number' ? Math.min(Math.max(args.limit, 1), 5) : 3;
    const result = await ctx.geoService.searchLocation(query, limit);
    const isOk = result.status !== 'error';

    return {
      record: {
        id,
        toolName,
        args: { query, limit },
        status: isOk ? 'ok' : 'error',
        summary: isOk
          ? `Nominatim devolvió ${result.results.length} ubicaciones para "${query}".`
          : result.error || 'Error consultando Nominatim.',
        sourcesUsed: isOk ? ['openstreetmap:nominatim'] : [],
        output: result,
        executedAt,
      },
      modelResponse: result as unknown as Record<string, unknown>,
    };
  }

  if (toolName === 'calculate_urban_route') {
    const originQuery = typeof args.originQuery === 'string' ? args.originQuery.trim() : '';
    const destinationQuery =
      typeof args.destinationQuery === 'string' ? args.destinationQuery.trim() : '';
    const rawProfile = typeof args.profile === 'string' ? args.profile : 'foot';
    const profile: RouteProfile =
      rawProfile === 'driving' || rawProfile === 'cycling' ? rawProfile : 'foot';

    const result = await ctx.geoService.calculateRoute({
      originQuery,
      destinationQuery,
      profile,
    });
    const isOk = result.status === 'ok';

    return {
      record: {
        id,
        toolName,
        args: { originQuery, destinationQuery, profile },
        status: isOk ? 'ok' : 'error',
        summary: isOk
          ? `Ruta ${profile}: ${result.distanceKm} km (~${result.durationMinutes} min, vía ${result.provider}).`
          : result.error || 'Error calculando ruta.',
        sourcesUsed: isOk ? [`openstreetmap:${result.provider}`] : [],
        output: result,
        executedAt,
      },
      modelResponse: result as unknown as Record<string, unknown>,
    };
  }

  if (toolName === 'propose_save_itinerary') {
    const payload: ItineraryPayload = {
      title: String(args.title || 'Itinerario urbano recomendado').trim(),
      origin: String(args.origin || 'Por definir').trim(),
      destination: String(args.destination || 'Servicio urbano').trim(),
      recommendedMode: String(args.recommendedMode || 'transporte_publico').trim(),
      notes: String(args.notes || '').trim(),
      sources: Array.isArray(args.sources)
        ? args.sources.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : [],
    };

    ctx.stagedItineraries.push({
      description: `Guardar itinerario "${payload.title}" (${payload.origin} -> ${payload.destination})`,
      payload,
    });

    const responseObj = {
      status: 'pending_confirmation',
      requiresConfirmation: true,
      message:
        'Solicitud de guardado preparada. No se modificará ningún registro hasta que el usuario confirme explícitamente.',
      payload,
    };

    return {
      record: {
        id,
        toolName,
        args: payload as unknown as Record<string, unknown>,
        status: 'pending_confirmation',
        summary: `Acción propuesta (pendiente de confirmación): "${payload.title}".`,
        sourcesUsed: payload.sources,
        output: responseObj,
        executedAt,
      },
      modelResponse: responseObj,
    };
  }

  return {
    record: {
      id,
      toolName,
      args,
      status: 'error',
      summary: `Herramienta desconocida: ${toolName}`,
      sourcesUsed: [],
      output: { error: `La herramienta "${toolName}" no está registrada.` },
      executedAt,
    },
    modelResponse: { error: `La herramienta "${toolName}" no está registrada.` },
  };
}
