import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AIUpstreamError, type AIInput, type AIProvider } from '../src/ai/provider.ts';
import { createApp } from '../src/server.ts';
import { GeoService } from '../src/tools/geoTool.ts';

class Phase7StubAIProvider implements AIProvider {
  readonly name = 'gemini-p7-stub';
  readonly model = 'gemini-3.5-flash-lite';
  private readonly mode: 'valid' | 'insufficient' | 'contradictory' | 'fail';

  constructor(mode: 'valid' | 'insufficient' | 'contradictory' | 'fail' = 'valid') {
    this.mode = mode;
  }

  async generateStructuredJson<T = Record<string, unknown>>(input: AIInput): Promise<T> {
    if (this.mode === 'fail') {
      throw new AIUpstreamError('Fallo simulado de Gemini API (503).');
    }

    if (input.userPrompt.includes('[PREGUNTA ACTUAL]')) {
      return {
        answer: 'Según las fuentes propias, el Hospital General Metropolitano atiende 24 horas.',
        sourcesCited: ['servicios_urbanos_base.csv (fila 5)'],
        unverifiedNotes: [],
      } as T;
    }

    if (this.mode === 'insufficient') {
      return {
        validationStatus: 'insufficient',
        needsClarification: true,
        issues: ['Falta origen y servicio requerido.'],
        clarificationQuestions: ['¿Desde dónde te desplazas y qué servicio necesitas?'],
        summary: 'Información insuficiente.',
        mobilityProfile: {
          originHint: '',
          destinationOrService: '',
          serviceCategory: 'otro',
          preferredModes: [],
          accessibilityNeeds: [],
          constraints: [],
          urgency: 'baja',
        },
        visualFindings: {
          imageProvided: false,
          detectedElements: [],
          urbanContext: '',
          textImageAlignment: 'not_applicable',
          visualNotes: '',
        },
        preliminaryRecommendations: [],
        nextQueriesForTools: [],
        sourcesCited: [],
      } as T;
    }

    if (this.mode === 'contradictory') {
      return {
        validationStatus: 'contradictory',
        needsClarification: true,
        issues: ['Pide ruta en silla de ruedas por escaleras empinadas.'],
        clarificationQuestions: ['¿Confirmas que necesitas una ruta accesible sin escaleras?'],
        summary: 'Contradicción detectada en restricciones.',
        mobilityProfile: {
          originHint: 'Centro',
          destinationOrService: 'Hospital',
          serviceCategory: 'salud',
          preferredModes: ['accesible'],
          accessibilityNeeds: ['silla de ruedas'],
          constraints: [],
          urgency: 'media',
        },
        visualFindings: {
          imageProvided: false,
          detectedElements: [],
          urbanContext: '',
          textImageAlignment: 'not_applicable',
          visualNotes: '',
        },
        preliminaryRecommendations: [],
        nextQueriesForTools: [],
        sourcesCited: [],
      } as T;
    }

    return {
      validationStatus: 'valid',
      needsClarification: false,
      issues: [],
      clarificationQuestions: [],
      summary: 'Se recomienda acudir al Hospital General Metropolitano.',
      mobilityProfile: {
        originHint: 'Estación Central Metro',
        destinationOrService: 'Hospital General Metropolitano',
        serviceCategory: 'salud',
        preferredModes: ['transporte_publico', 'accesible'],
        accessibilityNeeds: ['silla de ruedas'],
        constraints: [],
        urgency: 'alta',
      },
      visualFindings: {
        imageProvided: false,
        detectedElements: [],
        urbanContext: '',
        textImageAlignment: 'not_applicable',
        visualNotes: '',
      },
      preliminaryRecommendations: [
        {
          title: 'Hospital General Metropolitano (24h)',
          rationale: 'Urgencias 24 horas y acceso sin escalones.',
          suggestedMode: 'transporte_publico',
          requiresExternalVerification: false,
        },
      ],
      nextQueriesForTools: ['Hospital General Metropolitano'],
      sourcesCited: ['servicios_urbanos_base.csv (fila 5)'],
    } as T;
  }
}

async function startTempInstance(options: {
  storagePath: string;
  knowledgeDir: string;
  aiProvider: AIProvider;
  geoService?: GeoService;
}) {
  const { app } = createApp({
    aiProvider: options.aiProvider,
    geoService: options.geoService,
    knowledgeDir: options.knowledgeDir,
    storagePath: options.storagePath,
  });
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

test('Persistencia tras reinicio: recupera casos, análisis, chat, acciones, itinerarios y trazas', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movilidad-p7-'));
  const storagePath = path.join(tempRoot, 'db.json');
  const knowledgeDir = path.join(tempRoot, 'knowledge');
  await fs.mkdir(knowledgeDir, { recursive: true });
  for (const file of ['servicios_urbanos_base.csv', 'guia_movilidad_accesibilidad.txt']) {
    await fs.copyFile(path.resolve('data/knowledge', file), path.join(knowledgeDir, file));
  }

  let createdCaseId = '';
  let savedItineraryId = '';

  try {
    // 1. Primera ejecución del servidor
    const inst1 = await startTempInstance({
      storagePath,
      knowledgeDir,
      aiProvider: new Phase7StubAIProvider('valid'),
    });

    try {
      const analyzeRes = await fetch(`${inst1.baseUrl}/api/cases/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: 'Estoy en Estación Central en silla de ruedas y necesito urgencias médicas.',
        }),
      });
      assert.equal(analyzeRes.status, 200);
      const analyzed = await analyzeRes.json();
      createdCaseId = analyzed.id;

      // Chat contextual
      const chatRes = await fetch(`${inst1.baseUrl}/api/cases/${createdCaseId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '¿Cuál es el horario de atención?' }),
      });
      assert.equal(chatRes.status, 200);

      // Preparar y confirmar acción
      const prepRes = await fetch(`${inst1.baseUrl}/api/cases/${createdCaseId}/actions/save-itinerary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Itinerario Hospital 24h' }),
      });
      assert.equal(prepRes.status, 202);
      const prepBody = await prepRes.json();

      const confRes = await fetch(`${inst1.baseUrl}/api/actions/${prepBody.action.id}/confirm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      });
      assert.equal(confRes.status, 200);
      const confBody = await confRes.json();
      savedItineraryId = confBody.itinerary.id;
    } finally {
      await inst1.close();
    }

    // 2. Reinicio completo de la aplicación apuntando al mismo storagePath
    const inst2 = await startTempInstance({
      storagePath,
      knowledgeDir,
      aiProvider: new Phase7StubAIProvider('valid'),
    });

    try {
      const casesRes = await fetch(`${inst2.baseUrl}/api/cases`);
      assert.equal(casesRes.status, 200);
      const casesBody = await casesRes.json();
      assert.equal(casesBody.cases.length, 1);
      assert.equal(casesBody.cases[0].id, createdCaseId);
      assert.equal(casesBody.cases[0].status, 'completed');

      const chatHist = await (await fetch(`${inst2.baseUrl}/api/cases/${createdCaseId}/chat`)).json();
      assert.equal(chatHist.messages.length, 2);

      const tracesRes = await fetch(`${inst2.baseUrl}/api/cases/${createdCaseId}/traces`);
      assert.equal(tracesRes.status, 200);
      const tracesBody = await tracesRes.json();
      assert.ok(tracesBody.traces.length >= 4);
      assert.ok(tracesBody.traces.some((t: { agent: string }) => t.agent === 'mobility-triage-agent'));
      assert.ok(tracesBody.traces.some((t: { agent: string }) => t.agent === 'geo-services-agent'));
      assert.ok(tracesBody.traces.some((t: { agent: string }) => t.agent === 'contextual-chat-phase5'));
      assert.ok(tracesBody.traces.some((t: { agent: string }) => t.agent === 'action-executor'));

      const itinRes = await (await fetch(`${inst2.baseUrl}/api/itineraries`)).json();
      assert.equal(itinRes.itineraries.length, 1);
      assert.equal(itinRes.itineraries[0].id, savedItineraryId);
    } finally {
      await inst2.close();
    }
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('Validación integral: insuficiente, contradictorio y fallos de servicios externos (IA y mapas)', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'movilidad-p7-err-'));
  const storagePath = path.join(tempRoot, 'db.json');
  const knowledgeDir = path.join(tempRoot, 'knowledge');
  await fs.mkdir(knowledgeDir, { recursive: true });
  for (const file of ['servicios_urbanos_base.csv', 'guia_movilidad_accesibilidad.txt']) {
    await fs.copyFile(path.resolve('data/knowledge', file), path.join(knowledgeDir, file));
  }

  try {
    // 1. Entrada insuficiente
    const instInsuff = await startTempInstance({
      storagePath,
      knowledgeDir,
      aiProvider: new Phase7StubAIProvider('insufficient'),
    });
    try {
      const res = await fetch(`${instInsuff.baseUrl}/api/cases/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: 'Hola' }),
      });
      const body = await res.json();
      assert.equal(body.analysis.validationStatus, 'insufficient');
      assert.equal(body.analysis.needsClarification, true);
      assert.ok(body.analysis.clarificationQuestions.length > 0);
    } finally {
      await instInsuff.close();
    }

    // 2. Entrada contradictoria
    const instContra = await startTempInstance({
      storagePath,
      knowledgeDir,
      aiProvider: new Phase7StubAIProvider('contradictory'),
    });
    try {
      const res = await fetch(`${instContra.baseUrl}/api/cases/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: 'Silla de ruedas por escaleras' }),
      });
      const body = await res.json();
      assert.equal(body.analysis.validationStatus, 'contradictory');
      assert.equal(body.analysis.needsClarification, true);
    } finally {
      await instContra.close();
    }

    // 3. Fallo de servicio externo de IA (502 AI_UPSTREAM_ERROR)
    const instFailAI = await startTempInstance({
      storagePath,
      knowledgeDir,
      aiProvider: new Phase7StubAIProvider('fail'),
    });
    try {
      const res = await fetch(`${instFailAI.baseUrl}/api/cases/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: 'Ruta al centro de salud' }),
      });
      assert.equal(res.status, 502);
      const body = await res.json();
      assert.equal(body.code, 'AI_UPSTREAM_ERROR');
    } finally {
      await instFailAI.close();
    }

    // 4. Fallo de servicio externo de mapas (Nominatim timeout) con degradación controlada
    const failingGeo = new GeoService({
      minIntervalMs: 0,
      fetchFn: async () => {
        throw new Error('Network timeout');
      },
    });
    const instFailGeo = await startTempInstance({
      storagePath,
      knowledgeDir,
      aiProvider: new Phase7StubAIProvider('valid'),
      geoService: failingGeo,
    });
    try {
      const res = await fetch(`${instFailGeo.baseUrl}/api/cases/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: 'Urgencias en Estación Central en silla de ruedas',
          locationQuery: 'Hospital General Metropolitano',
        }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.geoContext.search.status, 'error');
      assert.ok(body.ragSources.length > 0);
    } finally {
      await instFailGeo.close();
    }
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});
