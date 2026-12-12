import { randomUUID } from 'node:crypto';
import { CaseNotFoundError, type CaseStore } from '../memory/store.ts';
import { buildRagContextBlock, retrieveRelevantChunks } from '../rag/retriever.ts';
import { GeoService } from '../tools/geoTool.ts';
import {
  executeRegisteredTool,
  getGeminiFunctionDeclarations,
  type ToolRuntimeContext,
} from '../tools/registry.ts';
import type {
  AgentTraceEntry,
  ChatMessageRecord,
  PendingActionRecord,
  ToolExecutionRecord,
} from '../types/domain.ts';
import { InputValidationError } from './analyzer.ts';
import type { AIProvider } from './provider.ts';

const CHAT_RESPONSE_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    answer: {
      type: 'string',
      description:
        'Respuesta clara en español basada únicamente en el caso, historial, fuentes propias y herramientas ejecutadas.',
    },
    sourcesCited: {
      type: 'array',
      items: { type: 'string' },
      description: 'Fuentes exactas utilizadas (documentos RAG, OpenStreetMap o herramientas).',
    },
    unverifiedNotes: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Aspectos que no pudieron verificarse con fuentes o herramientas y que no deben asumirse como hechos.',
    },
  },
  required: ['answer', 'sourcesCited', 'unverifiedNotes'],
};

export interface CaseChatInput {
  caseId: string;
  message: string;
}

export interface CaseChatDeps {
  store: CaseStore;
  provider: AIProvider;
  knowledgeDir?: string;
  geoService?: GeoService;
}

export interface CaseChatResult {
  caseId: string;
  userMessage: ChatMessageRecord;
  assistantMessage: ChatMessageRecord;
  newPendingActions: PendingActionRecord[];
  trace: AgentTraceEntry;
}

export async function chatWithCase(
  deps: CaseChatDeps,
  input: CaseChatInput,
): Promise<CaseChatResult> {
  const targetCase = deps.store.getCase(input.caseId);
  if (!targetCase) {
    throw new CaseNotFoundError(input.caseId);
  }

  const question = typeof input.message === 'string' ? input.message.trim() : '';
  if (!question) {
    throw new InputValidationError('Debes escribir una pregunta para continuar el chat del caso.');
  }

  const priorHistory = deps.store.getChatMessages(targetCase.id);
  const savedItineraries = deps.store.listItineraries(targetCase.id);
  const ragMatches = await retrieveRelevantChunks(question, {
    topK: 3,
    knowledgeDir: deps.knowledgeDir,
  });

  const geoService = deps.geoService ?? new GeoService();
  const toolExecutions: ToolExecutionRecord[] = [];
  const stagedItineraries: ToolRuntimeContext['stagedItineraries'] = [];
  const toolsUsed = [`${deps.provider.name}:${deps.provider.model}`];
  if (ragMatches.length > 0) {
    toolsUsed.push('rag-retriever');
  }

  const historyBlock =
    priorHistory.length > 0
      ? priorHistory
          .map((m) => `${m.role === 'user' ? 'Usuario' : 'Asistente'}: ${m.content}`)
          .join('\n')
      : 'Sin mensajes previos.';

  const caseContextBlock = [
    `ID del caso: ${targetCase.id} (estado: ${targetCase.status})`,
    `Solicitud inicial: ${targetCase.request.description || '(solo imagen)'}`,
    targetCase.analysis
      ? `Análisis inicial (${targetCase.analysis.validationStatus}): ${targetCase.analysis.summary}`
      : 'Sin análisis inicial.',
    targetCase.analysis?.mobilityProfile
      ? `Perfil: origen="${targetCase.analysis.mobilityProfile.originHint}", destino="${targetCase.analysis.mobilityProfile.destinationOrService}", accesibilidad=[${targetCase.analysis.mobilityProfile.accessibilityNeeds.join(', ')}]`
      : '',
    targetCase.geoContext?.route?.status === 'ok'
      ? `Ruta previa OSM: ${targetCase.geoContext.route.distanceKm} km, ~${targetCase.geoContext.route.durationMinutes} min`
      : '',
    savedItineraries.length > 0
      ? `Itinerarios guardados del caso: ${savedItineraries.map((i) => `${i.id} (${i.title})`).join(', ')}`
      : 'Itinerarios guardados: ninguno.',
    `Herramientas previas ejecutadas: ${(targetCase.toolExecutions ?? []).map((t) => `${t.toolName}: ${t.summary}`).join(' | ') || 'ninguna'}`,
  ]
    .filter(Boolean)
    .join('\n');

  let newToolResults = '';

  if (deps.provider.runWithTools) {
    const toolCtx: ToolRuntimeContext = {
      knowledgeDir: deps.knowledgeDir,
      geoService,
      stagedItineraries,
    };

    const toolLoop = await deps.provider.runWithTools({
      systemPrompt: [
        'Eres un asistente conversacional de movilidad urbana asociado a un caso específico.',
        'Usa herramientas solo si la nueva pregunta del usuario requiere consultar documentos propios (query_local_knowledge), buscar ubicaciones/rutas nuevas (search_urban_location, calculate_urban_route) o preparar el guardado de un itinerario (propose_save_itinerary).',
      ].join('\n'),
      userPrompt: [
        `[CONTEXTO DEL CASO]\n${caseContextBlock}`,
        `[HISTORIAL DE CONVERSACIÓN]\n${historyBlock}`,
        `[NUEVA PREGUNTA DEL USUARIO]\n${question}`,
      ].join('\n\n'),
      functionDeclarations: getGeminiFunctionDeclarations(),
      executeTool: async (name, args) => {
        const out = await executeRegisteredTool(name, args, toolCtx);
        toolExecutions.push(out.record);
        toolsUsed.push(name);
        return out.modelResponse;
      },
    });

    if (toolLoop.toolCalls.length > 0) {
      newToolResults = toolExecutions
        .map((e) => `- ${e.toolName} (${e.status}): ${e.summary} -> ${JSON.stringify(e.output)}`)
        .join('\n');
    }
  }

  const systemPrompt = [
    '[INSTRUCCIONES]',
    'Responde la pregunta de seguimiento del usuario sobre su caso de movilidad y servicios urbanos.',
    'Considera el historial de conversación, los datos del caso, los fragmentos RAG y los resultados de herramientas.',
    '[RESTRICCIONES]',
    '1. NO presentes información no verificada como un hecho. Si un dato (horario en tiempo real, tarifa no documentada, estado de ascensor hoy) no aparece en las fuentes o herramientas, indícalo claramente en unverifiedNotes y en tu respuesta.',
    '2. Cita en sourcesCited las fuentes exactas utilizadas.',
    '3. Responde en JSON válido según el esquema indicado.',
  ].join('\n');

  const userPrompt = [
    `[CONTEXTO DEL CASO]\n${caseContextBlock}`,
    `[HISTORIAL DE CONVERSACIÓN]\n${historyBlock}`,
    `[FRAGMENTOS RAG RELEVANTES PARA ESTA PREGUNTA]\n${buildRagContextBlock(ragMatches)}`,
    newToolResults ? `[NUEVAS HERRAMIENTAS EJECUTADAS]\n${newToolResults}` : '',
    `[PREGUNTA ACTUAL]\n${question}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const rawJson = await deps.provider.generateStructuredJson<Record<string, unknown>>({
    systemPrompt,
    userPrompt,
    responseJsonSchema: CHAT_RESPONSE_JSON_SCHEMA,
  });

  const answer =
    typeof rawJson.answer === 'string' && rawJson.answer.trim()
      ? rawJson.answer.trim()
      : 'No se pudo generar una respuesta contextual.';
  const sourcesCited = Array.isArray(rawJson.sourcesCited)
    ? rawJson.sourcesCited.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];
  const unverifiedNotes = Array.isArray(rawJson.unverifiedNotes)
    ? rawJson.unverifiedNotes.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];

  const ragSources = ragMatches.map((m) => m.source);
  const mergedSources = Array.from(
    new Set([
      ...sourcesCited,
      ...ragSources,
      ...toolExecutions.flatMap((t) => t.sourcesUsed),
    ]),
  );

  const now = new Date().toISOString();
  const userMessage: ChatMessageRecord = {
    id: `msg-${randomUUID().slice(0, 8)}`,
    role: 'user',
    content: question,
    createdAt: now,
  };

  const assistantMessage: ChatMessageRecord = {
    id: `msg-${randomUUID().slice(0, 8)}`,
    role: 'assistant',
    content: answer,
    createdAt: new Date().toISOString(),
    toolsUsed: Array.from(new Set(toolsUsed)),
    sourcesCited: mergedSources,
    unverifiedNotes,
  };

  deps.store.appendChatMessage(targetCase.id, userMessage);
  deps.store.appendChatMessage(targetCase.id, assistantMessage);

  if (toolExecutions.length > 0) {
    targetCase.toolExecutions = [...(targetCase.toolExecutions ?? []), ...toolExecutions];
  }

  const newPendingActions: PendingActionRecord[] = [];
  for (const staged of stagedItineraries) {
    newPendingActions.push(
      deps.store.createPendingSaveItineraryAction({
        caseId: targetCase.id,
        description: staged.description,
        payload: staged.payload,
      }),
    );
  }

  const trace: AgentTraceEntry = {
    timestamp: new Date().toISOString(),
    agent: 'contextual-chat-phase5',
    action: 'case_followup_chat',
    toolsUsed: Array.from(new Set(toolsUsed)),
    sourcesUsed: mergedSources,
    summary: `Chat en ${targetCase.id}: historial=${priorHistory.length} mensajes previos, nuevasHerramientas=${toolExecutions.length}`,
  };
  targetCase.traces.push(trace);
  deps.store.flush();

  return {
    caseId: targetCase.id,
    userMessage,
    assistantMessage,
    newPendingActions,
    trace,
  };
}
