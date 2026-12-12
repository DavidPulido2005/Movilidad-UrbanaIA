import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type {
  AIInput,
  AIProvider,
  ToolLoopInput,
  ToolLoopResult,
} from '../src/ai/provider.ts';
import { createApp } from '../src/server.ts';
import { GeoService } from '../src/tools/geoTool.ts';

class ToolSelectingStubAIProvider implements AIProvider {
  readonly name = 'gemini-tool-stub';
  readonly model = 'gemini-3.5-flash-lite';
  lastStructuredPrompt = '';

  async runWithTools(input: ToolLoopInput): Promise<ToolLoopResult> {
    const ragRes = await input.executeTool('query_local_knowledge', {
      query: 'Hospital General Metropolitano urgencias 24 horas',
      topK: 2,
    });
    const geoRes = await input.executeTool('search_urban_location', {
      query: 'Hospital General Metropolitano',
      limit: 1,
    });
    const actionRes = await input.executeTool('propose_save_itinerary', {
      title: 'Ruta accesible al Hospital General Metropolitano',
      origin: 'Estación Central Metro',
      destination: 'Hospital General Metropolitano',
      recommendedMode: 'transporte_publico',
      notes: 'Acceso sin escalones y atención 24 horas.',
      sources: ['servicios_urbanos_base.csv (fila 5)', 'openstreetmap:nominatim'],
    });

    return {
      finalText: 'Herramientas ejecutadas.',
      toolCalls: [
        { toolName: 'query_local_knowledge', args: { query: 'Hospital' }, response: ragRes },
        { toolName: 'search_urban_location', args: { query: 'Hospital' }, response: geoRes },
        { toolName: 'propose_save_itinerary', args: {}, response: actionRes },
      ],
    };
  }

  async generateStructuredJson<T = Record<string, unknown>>(input: AIInput): Promise<T> {
    this.lastStructuredPrompt = input.userPrompt;
    return {
      validationStatus: 'valid',
      needsClarification: false,
      issues: [],
      clarificationQuestions: [],
      summary: 'Ruta verificada hacia el Hospital General Metropolitano con acceso sin escalones.',
      mobilityProfile: {
        originHint: 'Estación Central Metro',
        destinationOrService: 'Hospital General Metropolitano',
        serviceCategory: 'salud',
        preferredModes: ['transporte_publico', 'accesible'],
        accessibilityNeeds: ['sin escalones'],
        constraints: ['urgencia nocturna'],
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
          rationale: 'Atención 24h y acceso sin escalones.',
          suggestedMode: 'transporte_publico',
          requiresExternalVerification: false,
        },
      ],
      nextQueriesForTools: [],
      sourcesCited: ['servicios_urbanos_base.csv (fila 5)', 'openstreetmap:nominatim'],
    } as T;
  }
}

async function withTempPhase4Server(
  aiProvider: AIProvider,
  fn: (baseUrl: string) => Promise<void>,
) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'movilidad-p4-'));
  const baseDir = path.resolve('data/knowledge');
  for (const file of ['servicios_urbanos_base.csv', 'guia_movilidad_accesibilidad.txt']) {
    await fs.copyFile(path.join(baseDir, file), path.join(tempDir, file));
  }

  const geoService = new GeoService({
    minIntervalMs: 0,
    fetchFn: async () =>
      new Response(
        JSON.stringify([
          {
            display_name: 'Hospital General Metropolitano, Centro',
            lat: '4.615',
            lon: '-74.075',
            category: 'amenity',
            type: 'hospital',
          },
        ]),
        { status: 200 },
      ),
  });

  const { app } = createApp({
    aiProvider,
    geoService,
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

test('GET /api/tools expone herramientas de conocimiento, geo y acción con confirmación', async () => {
  await withTempPhase4Server(new ToolSelectingStubAIProvider(), async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/tools`);
    assert.equal(res.status, 200);
    const body = await res.json();
    const names = body.tools.map((t: { name: string }) => t.name);
    assert.ok(names.includes('query_local_knowledge'));
    assert.ok(names.includes('search_urban_location'));
    assert.ok(names.includes('calculate_urban_route'));
    assert.ok(names.includes('propose_save_itinerary'));
  });
});

test('La selección de herramientas ejecuta RAG/OSM y requiere confirmación explícita antes de guardar itinerario', async () => {
  const provider = new ToolSelectingStubAIProvider();
  await withTempPhase4Server(provider, async (baseUrl) => {
    // 1. Análisis con selección de herramientas
    const analyzeRes = await fetch(`${baseUrl}/api/cases/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: 'Necesito ir al Hospital General Metropolitano desde Estación Central y guardar la recomendación.',
      }),
    });
    assert.equal(analyzeRes.status, 200);
    const caseData = await analyzeRes.json();

    assert.equal(caseData.toolExecutions.length, 3);
    assert.match(provider.lastStructuredPrompt, /\[RESULTADOS DE HERRAMIENTAS EJECUTADAS\]/);
    assert.equal(caseData.pendingActions.length, 1);
    const pendingAction = caseData.pendingActions[0];
    assert.equal(pendingAction.status, 'pending_confirmation');

    // 2. Antes de confirmar, NO debe haber itinerarios guardados
    const beforeItin = await (await fetch(`${baseUrl}/api/itineraries`)).json();
    assert.equal(beforeItin.itineraries.length, 0);

    // 3. Confirmación explícita ejecuta efectivamente la acción
    const confirmRes = await fetch(`${baseUrl}/api/actions/${pendingAction.id}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(confirmRes.status, 200);
    const confirmBody = await confirmRes.json();
    assert.equal(confirmBody.executed, true);
    assert.equal(confirmBody.status, 'executed');
    assert.ok(confirmBody.itinerary.id);

    // 4. Verificación efectiva del registro guardado y estado del caso
    const afterItin = await (await fetch(`${baseUrl}/api/itineraries`)).json();
    assert.equal(afterItin.itineraries.length, 1);
    assert.equal(afterItin.itineraries[0].id, confirmBody.itinerary.id);

    const updatedCase = await (await fetch(`${baseUrl}/api/cases/${caseData.id}`)).json();
    assert.equal(updatedCase.status, 'completed');
    assert.equal(updatedCase.savedItineraryIds[0], confirmBody.itinerary.id);

    // 5. Reconfirmar la misma acción debe fallar con 409
    const duplicateRes = await fetch(`${baseUrl}/api/actions/${pendingAction.id}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(duplicateRes.status, 409);
  });
});

test('Preparar y cancelar una acción mantiene intacto el registro de itinerarios', async () => {
  const provider = new ToolSelectingStubAIProvider();
  await withTempPhase4Server(provider, async (baseUrl) => {
    const analyzeRes = await fetch(`${baseUrl}/api/cases/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'Ruta al centro de trámites.' }),
    });
    const caseData = await analyzeRes.json();

    const prepRes = await fetch(`${baseUrl}/api/cases/${caseData.id}/actions/save-itinerary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Itinerario manual' }),
    });
    assert.equal(prepRes.status, 202);
    const prepBody = await prepRes.json();
    assert.equal(prepBody.requiresConfirmation, true);

    const cancelRes = await fetch(`${baseUrl}/api/actions/${prepBody.action.id}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: false }),
    });
    assert.equal(cancelRes.status, 200);
    const cancelBody = await cancelRes.json();
    assert.equal(cancelBody.executed, false);
    assert.equal(cancelBody.status, 'cancelled');

    const itineraries = await (await fetch(`${baseUrl}/api/itineraries`)).json();
    assert.equal(itineraries.itineraries.length, 0);
  });
});
