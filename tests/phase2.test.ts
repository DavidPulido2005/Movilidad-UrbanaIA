import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMobilityPromptPayload } from '../src/ai/prompts.ts';
import { GeminiAIProvider, type AIInput, type AIProvider } from '../src/ai/provider.ts';
import { createApp } from '../src/server.ts';

class StubAIProvider implements AIProvider {
  readonly name = 'gemini-stub';
  readonly model = 'gemini-3.5-flash-lite';
  lastInput: AIInput | null = null;
  private readonly responder: (input: AIInput) => Record<string, unknown>;

  constructor(responder: (input: AIInput) => Record<string, unknown>) {
    this.responder = responder;
  }

  async generateStructuredJson<T = Record<string, unknown>>(input: AIInput): Promise<T> {
    this.lastInput = input;
    return this.responder(input) as T;
  }
}

async function withServer(
  aiProvider: AIProvider | undefined,
  fn: (baseUrl: string) => Promise<void>,
) {
  const { app } = createApp(aiProvider ? { aiProvider } : {});
  const server = app.listen(0);
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('buildMobilityPromptPayload incluye instrucciones, contexto, restricciones y formato', () => {
  const payload = buildMobilityPromptPayload({
    description: 'Necesito ir al centro de salud más cercano en silla de ruedas.',
    hasImage: true,
    imageName: 'paradero.jpg',
  });

  assert.match(payload.systemPrompt, /\[INSTRUCCIONES\]/);
  assert.match(payload.systemPrompt, /\[CONTEXTO\]/);
  assert.match(payload.systemPrompt, /\[RESTRICCIONES\]/);
  assert.match(payload.systemPrompt, /\[FORMATO DE RESPUESTA\]/);
  assert.match(payload.userPrompt, /paradero\.jpg/);
  assert.ok(payload.responseJsonSchema);
});

test('GET /api/prompts expone la especificación de ingeniería de prompts', async () => {
  await withServer(undefined, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/prompts`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.id, 'mobility-multimodal-v1');
    assert.ok(Array.isArray(body.constraints) && body.constraints.length >= 4);
  });
});

test('POST /api/cases/analyze procesa texto + imagen y retorna JSON estructurado válido', async () => {
  const stub = new StubAIProvider(() => ({
    validationStatus: 'valid',
    needsClarification: false,
    issues: [],
    clarificationQuestions: [],
    summary: 'Usuario en silla de ruedas busca centro de salud accesible desde Estación Central.',
    mobilityProfile: {
      originHint: 'Estación Central',
      destinationOrService: 'Centro de salud accesible',
      serviceCategory: 'salud',
      preferredModes: ['transporte_publico', 'accesible'],
      accessibilityNeeds: ['silla de ruedas', 'rampa'],
      constraints: ['evitar escaleras'],
      urgency: 'media',
    },
    visualFindings: {
      imageProvided: true,
      detectedElements: ['señal de estación', 'rampa peatonal'],
      urbanContext: 'Acceso a estación urbana con rampa lateral.',
      textImageAlignment: 'consistent',
      visualNotes: 'El entorno muestra acceso nivelado.',
    },
    preliminaryRecommendations: [
      {
        title: 'Priorizar ruta en transporte troncal accesible',
        rationale: 'Se requiere acceso sin escaleras hacia un centro de salud.',
        suggestedMode: 'transporte_publico',
        requiresExternalVerification: true,
      },
    ],
    nextQueriesForTools: ['centro de salud accesible Estación Central'],
  }));

  await withServer(stub, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/cases/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: 'Estoy en Estación Central en silla de ruedas y busco un centro de salud cercano.',
        imageBase64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
        imageMimeType: 'image/png',
        imageName: 'estacion.png',
      }),
    });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.status, 'analyzed');
    assert.equal(body.analysis.validationStatus, 'valid');
    assert.equal(body.analysis.needsClarification, false);
    assert.equal(body.analysis.visualFindings.imageProvided, true);
    assert.equal(body.analysis.visualFindings.textImageAlignment, 'consistent');
    assert.equal(stub.lastInput?.imageMimeType, 'image/png');
    assert.equal(stub.lastInput?.imageBase64, 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB');
  });
});

test('POST /api/cases/analyze marca caso como needs_clarification ante entrada insuficiente o contradictoria', async () => {
  const stub = new StubAIProvider(() => ({
    validationStatus: 'contradictory',
    needsClarification: false, // La normalización debe forzar true si no es valid
    issues: ['Indica requerir silla de ruedas pero solicita ruta por sendero con escaleras.'],
    clarificationQuestions: ['¿Necesitas una ruta 100% libre de escaleras?'],
    summary: 'Se detectó una contradicción en las restricciones de accesibilidad.',
    mobilityProfile: {
      originHint: 'Parque Norte',
      destinationOrService: 'Biblioteca',
      serviceCategory: 'accesibilidad',
      preferredModes: ['accesible'],
      accessibilityNeeds: ['silla de ruedas'],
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
  }));

  await withServer(stub, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/cases/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: 'Voy en silla de ruedas desde Parque Norte, recomiéndame las escaleras más rápidas.',
      }),
    });

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.status, 'needs_clarification');
    assert.equal(body.analysis.validationStatus, 'contradictory');
    assert.equal(body.analysis.needsClarification, true);
    assert.equal(body.analysis.clarificationQuestions.length, 1);
  });
});

test('POST /api/cases/analyze valida entrada vacía, MIME inválido y falta de GEMINI_API_KEY', async () => {
  const unconfigured = new GeminiAIProvider({ apiKey: '', model: 'gemini-3.5-flash-lite' });

  await withServer(unconfigured, async (baseUrl) => {
    const emptyRes = await fetch(`${baseUrl}/api/cases/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: '   ' }),
    });
    assert.equal(emptyRes.status, 400);

    const badMimeRes = await fetch(`${baseUrl}/api/cases/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: 'Ruta al centro',
        imageBase64: 'YWJj',
        imageMimeType: 'application/pdf',
      }),
    });
    assert.equal(badMimeRes.status, 400);

    const noKeyRes = await fetch(`${baseUrl}/api/cases/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'Necesito llegar a la estación central desde el norte.' }),
    });
    assert.equal(noKeyRes.status, 503);
    const noKeyBody = await noKeyRes.json();
    assert.equal(noKeyBody.code, 'AI_NOT_CONFIGURED');
  });
});
