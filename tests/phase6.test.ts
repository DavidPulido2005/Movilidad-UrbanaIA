import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AIInput, AIProvider } from '../src/ai/provider.ts';
import { createApp } from '../src/server.ts';
import { GeoService } from '../src/tools/geoTool.ts';

class OrchestratorStubAIProvider implements AIProvider {
  readonly name = 'gemini-orch-stub';
  readonly model = 'gemini-3.5-flash-lite';
  private readonly mode: 'valid' | 'insufficient';

  constructor(mode: 'valid' | 'insufficient') {
    this.mode = mode;
  }

  async generateStructuredJson<T = Record<string, unknown>>(_input: AIInput): Promise<T> {
    if (this.mode === 'insufficient') {
      return {
        validationStatus: 'insufficient',
        needsClarification: true,
        issues: ['Falta ubicación y servicio solicitado.'],
        clarificationQuestions: ['¿En qué zona te encuentras y qué servicio necesitas?'],
        summary: 'Información insuficiente para recomendar.',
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

    return {
      validationStatus: 'valid',
      needsClarification: false,
      issues: [],
      clarificationQuestions: [],
      summary: 'Ruta accesible hacia Hospital General Metropolitano.',
      mobilityProfile: {
        originHint: 'Estación Central',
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
          title: 'Hospital General Metropolitano',
          rationale: 'Urgencias 24h y acceso sin escalones.',
          suggestedMode: 'transporte_publico',
          requiresExternalVerification: false,
        },
      ],
      nextQueriesForTools: ['Hospital General Metropolitano'],
      sourcesCited: ['servicios_urbanos_base.csv (fila 5)'],
    } as T;
  }
}

async function withTempPhase6Server(
  options: { aiProvider: AIProvider; geoService?: GeoService },
  fn: (baseUrl: string) => Promise<void>,
) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'movilidad-p6-'));
  const baseDir = path.resolve('data/knowledge');
  for (const file of ['servicios_urbanos_base.csv', 'guia_movilidad_accesibilidad.txt']) {
    await fs.copyFile(path.join(baseDir, file), path.join(tempDir, file));
  }

  const { app } = createApp({
    aiProvider: options.aiProvider,
    geoService: options.geoService,
    knowledgeDir: tempDir,
    storagePath: null,
  });
  const server = app.listen(0);

  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

test('GET /api/agents expone el orquestador y al menos dos agentes especializados', async () => {
  await withTempPhase6Server({ aiProvider: new OrchestratorStubAIProvider('valid') }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/agents`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.id, 'mobility-orchestrator');
    assert.ok(body.agents.length >= 2);
    assert.ok(body.flowRules.length >= 3);
  });
});

test('Orquestador omite geo-services-agent cuando mobility-triage-agent exige aclaración', async () => {
  let geoCalls = 0;
  const geoService = new GeoService({
    minIntervalMs: 0,
    fetchFn: async () => {
      geoCalls += 1;
      return new Response('[]', { status: 200 });
    },
  });

  await withTempPhase6Server(
    { aiProvider: new OrchestratorStubAIProvider('insufficient'), geoService },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/cases/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: 'Ayuda',
          locationQuery: 'Centro',
        }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();

      assert.equal(body.status, 'needs_clarification');
      assert.equal(body.orchestration.flow, 'clarification_short_circuit');
      assert.deepEqual(body.orchestration.executedAgents, ['mobility-triage-agent']);
      assert.deepEqual(body.orchestration.skippedAgents, ['geo-services-agent']);
      assert.equal(geoCalls, 0);
    },
  );
});

test('Orquestador ejecuta ambos agentes y geo-services-agent degrada con gracia si falla Nominatim', async () => {
  const failingGeoService = new GeoService({
    minIntervalMs: 0,
    fetchFn: async () => new Response('Unavailable', { status: 503 }),
  });

  await withTempPhase6Server(
    { aiProvider: new OrchestratorStubAIProvider('valid'), geoService: failingGeoService },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/cases/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description: 'Estoy en silla de ruedas en Estación Central y busco urgencias médicas.',
          locationQuery: 'Hospital General Metropolitano',
        }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();

      assert.equal(body.status, 'analyzed');
      assert.equal(body.orchestration.flow, 'full_multi_agent');
      assert.deepEqual(body.orchestration.executedAgents, [
        'mobility-triage-agent',
        'geo-services-agent',
      ]);
      assert.equal(body.orchestration.skippedAgents.length, 0);

      const geoDecision = body.orchestration.decisions.find(
        (d: { agent: string }) => d.agent === 'geo-services-agent',
      );
      assert.equal(geoDecision.decision, 'resolve_with_rag_fallback');
      assert.ok(body.ragSources.length > 0);
      assert.ok(body.traces.length >= 3);
    },
  );
});

test('Agente 1 recibe origen y destino del mapa/formulario aunque no se escriban en el texto libre', async () => {
  const capturedPrompts: string[] = [];
  const captureProvider: AIProvider = {
    name: 'capture',
    model: 'gemini-3.5-flash-lite',
    async generateStructuredJson<T>(input: AIInput): Promise<T> {
      capturedPrompts.push(input.userPrompt);
      return new OrchestratorStubAIProvider('valid').generateStructuredJson<T>(input);
    },
  };

  await withTempPhase6Server({ aiProvider: captureProvider }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/cases/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: 'Quiero ir en transporte público.',
        originQuery: '4.60970, -74.08170',
        destinationQuery: 'Hospital San Ignacio, Bogotá',
        routeProfile: 'foot',
      }),
    });
    assert.equal(res.status, 200);
    assert.match(capturedPrompts[0], /Origen indicado en formulario\/mapa: 4\.60970, -74\.08170/);
    assert.match(capturedPrompts[0], /Destino indicado en formulario\/mapa: Hospital San Ignacio, Bogotá/);
  });
});

test('Agente 1 marca insufficient si se pide recorrido o destino sin ningún punto de origen', async () => {
  const noOriginProvider: AIProvider = {
    name: 'no-origin-stub',
    model: 'gemini-3.5-flash-lite',
    async generateStructuredJson<T>(): Promise<T> {
      return {
        validationStatus: 'valid',
        needsClarification: false,
        issues: [],
        clarificationQuestions: [],
        summary: 'Quiere ir al Hospital San Ignacio.',
        mobilityProfile: {
          originHint: '',
          destinationOrService: 'Hospital San Ignacio',
          serviceCategory: 'salud',
          preferredModes: ['transporte_publico'],
          accessibilityNeeds: [],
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
    },
  };

  await withTempPhase6Server({ aiProvider: noOriginProvider }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/cases/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: 'Quiero llegar en bus.',
        destinationQuery: 'Hospital San Ignacio, Bogotá',
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'needs_clarification');
    assert.equal(body.analysis.validationStatus, 'insufficient');
    assert.equal(body.analysis.needsClarification, true);
    assert.equal(body.orchestration.flow, 'clarification_short_circuit');
    assert.ok(body.analysis.clarificationQuestions.length > 0);
  });
});
