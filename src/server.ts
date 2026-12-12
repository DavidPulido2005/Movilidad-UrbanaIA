import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { orchestrateCase, ORCHESTRATOR_SPEC } from './agents/orchestrator.ts';
import { InputValidationError } from './ai/analyzer.ts';
import { chatWithCase } from './ai/chat.ts';
import { MOBILITY_PROMPT_SPEC } from './ai/prompts.ts';
import {
  AIConfigurationError,
  AIUpstreamError,
  GeminiAIProvider,
  type AIProvider,
} from './ai/provider.ts';
import { getApiCatalog } from './config/apiCatalog.ts';
import { getArchitectureOverview } from './config/architecture.ts';
import { loadConfig } from './config/env.ts';
import {
  ActionNotFoundError,
  ActionStateError,
  CaseNotFoundError,
  CaseStore,
} from './memory/store.ts';
import {
  DEFAULT_KNOWLEDGE_DIR,
  ingestKnowledgeDocument,
  KnowledgeInputError,
  listKnowledgeSources,
  retrieveRelevantChunks,
} from './rag/retriever.ts';
import { executeSaveItineraryAction } from './tools/actionTool.ts';
import { GeoService, type RouteProfile } from './tools/geoTool.ts';
import { REGISTERED_TOOLS } from './tools/registry.ts';
import type { ItineraryPayload } from './types/domain.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '../public');

export interface CreateAppOptions {
  aiProvider?: AIProvider;
  geoService?: GeoService;
  knowledgeDir?: string;
  store?: CaseStore;
  storagePath?: string | null;
}

export function createApp(options: CreateAppOptions = {}) {
  const config = loadConfig();
  const knowledgeDir = options.knowledgeDir ?? DEFAULT_KNOWLEDGE_DIR;
  const store = options.store ?? new CaseStore({ storagePath: options.storagePath });
  const aiProvider =
    options.aiProvider ??
    new GeminiAIProvider({
      apiKey: config.aiApiKey,
      model: config.aiModel,
    });
  const geoService =
    options.geoService ??
    new GeoService({
      userAgent: config.geoUserAgent,
    });

  const app = express();

  app.use(express.json({ limit: '12mb' }));
  app.use(express.static(publicDir));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'movilidad-urbana-ia',
      aiProvider: aiProvider.name,
      aiModel: aiProvider.model,
      aiConfigured: Boolean(config.aiApiKey) || Boolean(options.aiProvider),
      geoProvider: config.geoProvider,
      phasesReady: [
        'Fase 1: Diseño, alcance, usuarios y arquitectura implementada',
        'Fase 2: IA generativa, prompts y análisis multimodal (Gemini API)',
        'Fase 3: Datos propios, documentos (PDF/TXT/CSV), RAG y geolocalización OSM',
        'Fase 4: Herramientas seleccionables y acciones verificables con confirmación',
        'Fase 5: Chat contextual y memoria conversacional por caso',
        'Fase 6: Agentes especializados y orquestador con flujo condicional',
        'Fase 7: Persistencia en disco, trazabilidad y validación integral',
      ],
    });
  });

  app.get('/api/architecture', (_req, res) => {
    res.json(getArchitectureOverview());
  });

  app.get('/api/agents', (_req, res) => {
    res.json(ORCHESTRATOR_SPEC);
  });

  app.get('/api/endpoints', (_req, res) => {
    res.json(getApiCatalog());
  });

  app.get('/api/prompts', (_req, res) => {
    res.json(MOBILITY_PROMPT_SPEC);
  });

  app.get('/api/tools', (_req, res) => {
    res.json({ tools: REGISTERED_TOOLS });
  });

  app.get('/api/knowledge', async (_req, res) => {
    try {
      const sources = await listKnowledgeSources(knowledgeDir);
      res.json({ sources });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error listando fuentes';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/knowledge/upload', async (req, res) => {
    try {
      const { filename, contentBase64, textContent } = req.body ?? {};
      const saved = await ingestKnowledgeDocument({
        filename,
        contentBase64,
        textContent,
        knowledgeDir,
      });
      res.status(201).json({ ok: true, document: saved });
    } catch (error) {
      if (error instanceof KnowledgeInputError) {
        res.status(400).json({ error: error.message, code: 'INVALID_DOCUMENT' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Error cargando documento';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/knowledge/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const topK = Number(req.query.topK ?? '4');
    if (!q) {
      res.status(400).json({ error: 'El parámetro de consulta "q" es obligatorio.' });
      return;
    }

    const matches = await retrieveRelevantChunks(q, {
      topK: Number.isFinite(topK) ? Math.min(Math.max(topK, 1), 10) : 4,
      knowledgeDir,
    });
    const sources = Array.from(new Set(matches.map((m) => m.source)));
    res.json({ query: q, sources, matches });
  });

  app.get('/api/geo/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const limit = Number(req.query.limit ?? '5');
    if (!q) {
      res.status(400).json({ error: 'El parámetro "q" es obligatorio.' });
      return;
    }

    const result = await geoService.searchLocation(q, Number.isFinite(limit) ? limit : 5);
    res.status(result.status === 'error' ? 502 : 200).json(result);
  });

  app.get('/api/geo/reverse', async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (
      req.query.lat === undefined ||
      req.query.lon === undefined ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      res.status(400).json({ error: 'Los parámetros numéricos válidos "lat" y "lon" son obligatorios.' });
      return;
    }

    const result = await geoService.reverseGeocode(lat, lon);
    res.status(result.status === 'error' ? 502 : 200).json(result);
  });

  app.get('/api/geo/ip', async (_req, res) => {
    const result = await geoService.locateByPublicIp();
    res.status(result.status === 'error' ? 502 : 200).json(result);
  });

  app.post('/api/geo/route', async (req, res) => {
    const { originQuery, destinationQuery, profile } = req.body ?? {};
    if (
      typeof originQuery !== 'string' ||
      !originQuery.trim() ||
      typeof destinationQuery !== 'string' ||
      !destinationQuery.trim()
    ) {
      res.status(400).json({ error: 'Debes indicar "originQuery" y "destinationQuery".' });
      return;
    }

    const validProfile: RouteProfile =
      profile === 'driving' || profile === 'cycling' ? profile : 'foot';
    const result = await geoService.calculateRoute({
      originQuery: originQuery.trim(),
      destinationQuery: destinationQuery.trim(),
      profile: validProfile,
    });
    res.status(result.status === 'error' ? 502 : 200).json(result);
  });

  app.post('/api/cases/analyze', async (req, res) => {
    try {
      const {
        description,
        imageBase64,
        imageMimeType,
        imageName,
        locationQuery,
        originQuery,
        destinationQuery,
        routeProfile,
      } = req.body ?? {};

      const caseRecord = await orchestrateCase(
        aiProvider,
        {
          description,
          imageBase64,
          imageMimeType,
          imageName,
          locationQuery,
          originQuery,
          destinationQuery,
          routeProfile,
        },
        {
          knowledgeDir,
          geoService,
          store,
        },
      );
      res.status(200).json(caseRecord);
    } catch (error) {
      if (error instanceof InputValidationError) {
        res.status(400).json({ error: error.message, code: 'INVALID_INPUT' });
        return;
      }
      if (error instanceof AIConfigurationError) {
        res.status(503).json({ error: error.message, code: 'AI_NOT_CONFIGURED' });
        return;
      }
      if (error instanceof AIUpstreamError) {
        res.status(502).json({ error: error.message, code: 'AI_UPSTREAM_ERROR' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Error inesperado';
      res.status(500).json({ error: message, code: 'INTERNAL_ERROR' });
    }
  });

  app.get('/api/cases', (_req, res) => {
    res.json({ cases: store.listCases() });
  });

  app.get('/api/cases/:id', (req, res) => {
    const found = store.getCase(req.params.id);
    if (!found) {
      res.status(404).json({ error: `Caso "${req.params.id}" no encontrado.` });
      return;
    }
    res.json(found);
  });

  app.get('/api/cases/:id/traces', (req, res) => {
    const found = store.getCase(req.params.id);
    if (!found) {
      res.status(404).json({ error: `Caso "${req.params.id}" no encontrado.` });
      return;
    }
    res.json({ caseId: found.id, traces: found.traces });
  });

  app.get('/api/cases/:id/chat', (req, res) => {
    try {
      const messages = store.getChatMessages(req.params.id);
      res.json({ caseId: req.params.id, messages });
    } catch (error) {
      if (error instanceof CaseNotFoundError) {
        res.status(404).json({ error: error.message });
        return;
      }
      const message = error instanceof Error ? error.message : 'Error leyendo chat';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/cases/:id/chat', async (req, res) => {
    try {
      const { message } = req.body ?? {};
      const result = await chatWithCase(
        {
          store,
          provider: aiProvider,
          knowledgeDir,
          geoService,
        },
        {
          caseId: req.params.id,
          message,
        },
      );
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof CaseNotFoundError) {
        res.status(404).json({ error: error.message, code: 'CASE_NOT_FOUND' });
        return;
      }
      if (error instanceof InputValidationError) {
        res.status(400).json({ error: error.message, code: 'INVALID_INPUT' });
        return;
      }
      if (error instanceof AIConfigurationError) {
        res.status(503).json({ error: error.message, code: 'AI_NOT_CONFIGURED' });
        return;
      }
      if (error instanceof AIUpstreamError) {
        res.status(502).json({ error: error.message, code: 'AI_UPSTREAM_ERROR' });
        return;
      }
      const message = error instanceof Error ? error.message : 'Error en chat contextual';
      res.status(500).json({ error: message, code: 'INTERNAL_ERROR' });
    }
  });

  app.post('/api/cases/:id/actions/save-itinerary', (req, res) => {
    const caseId = req.params.id;
    const found = store.getCase(caseId);
    if (!found) {
      res.status(404).json({ error: `Caso "${caseId}" no encontrado.` });
      return;
    }

    const body = (req.body ?? {}) as Partial<ItineraryPayload>;
    const firstRec = found.analysis?.preliminaryRecommendations?.[0];
    const payload: ItineraryPayload = {
      title:
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim()
          : firstRec?.title || 'Itinerario urbano recomendado',
      origin:
        typeof body.origin === 'string' && body.origin.trim()
          ? body.origin.trim()
          : found.request.originQuery ||
            found.analysis?.mobilityProfile.originHint ||
            'Origen por definir',
      destination:
        typeof body.destination === 'string' && body.destination.trim()
          ? body.destination.trim()
          : found.request.destinationQuery ||
            found.analysis?.mobilityProfile.destinationOrService ||
            'Servicio urbano',
      recommendedMode:
        typeof body.recommendedMode === 'string' && body.recommendedMode.trim()
          ? body.recommendedMode.trim()
          : firstRec?.suggestedMode ||
            found.analysis?.mobilityProfile.preferredModes[0] ||
            'transporte_publico',
      notes:
        typeof body.notes === 'string' && body.notes.trim()
          ? body.notes.trim()
          : found.analysis?.summary || found.request.description,
      sources: Array.isArray(body.sources)
        ? body.sources.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : found.analysis?.sourcesCited ?? [],
    };

    const result = executeSaveItineraryAction(store, {
      caseId,
      confirmed: false,
      payload,
    });
    res.status(202).json(result);
  });

  app.post('/api/actions/:actionId/confirm', (req, res) => {
    try {
      const { confirm } = req.body ?? {};
      if (typeof confirm !== 'boolean') {
        res.status(400).json({
          error: 'Debes enviar { "confirm": true } o { "confirm": false } explícitamente.',
        });
        return;
      }

      const existing = store.getAction(req.params.actionId);
      if (!existing) {
        res.status(404).json({ error: `Acción "${req.params.actionId}" no encontrada.` });
        return;
      }

      const result = executeSaveItineraryAction(store, {
        caseId: existing.caseId,
        actionId: existing.id,
        confirmed: confirm,
      });
      res.status(200).json(result);
    } catch (error) {
      if (error instanceof ActionNotFoundError || error instanceof CaseNotFoundError) {
        res.status(404).json({ error: error.message });
        return;
      }
      if (error instanceof ActionStateError) {
        res.status(409).json({ error: error.message });
        return;
      }
      const message = error instanceof Error ? error.message : 'Error confirmando acción';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/itineraries', (req, res) => {
    const caseId = typeof req.query.caseId === 'string' ? req.query.caseId : undefined;
    res.json({ itineraries: store.listItineraries(caseId) });
  });

  return { app, config, store };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { app, config } = createApp();
  app.listen(config.port, () => {
    console.log(`Servidor iniciado en http://localhost:${config.port}`);
  });
}
