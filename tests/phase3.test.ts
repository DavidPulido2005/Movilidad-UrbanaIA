import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AIInput, AIProvider } from '../src/ai/provider.ts';
import { createApp } from '../src/server.ts';
import { GeoService, type FetchLike } from '../src/tools/geoTool.ts';

class CaptureAIProvider implements AIProvider {
  readonly name = 'gemini-capture';
  readonly model = 'gemini-3.5-flash-lite';
  lastInput: AIInput | null = null;

  async generateStructuredJson<T = Record<string, unknown>>(input: AIInput): Promise<T> {
    this.lastInput = input;
    return {
      validationStatus: 'valid',
      needsClarification: false,
      issues: [],
      clarificationQuestions: [],
      summary: 'Se recomienda acudir al Hospital General Metropolitano por atención 24h y rampa.',
      mobilityProfile: {
        originHint: 'Estación Central',
        destinationOrService: 'Hospital General Metropolitano',
        serviceCategory: 'salud',
        preferredModes: ['transporte_publico', 'accesible'],
        accessibilityNeeds: ['silla de ruedas'],
        constraints: ['después de las 19:00'],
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
          title: 'Hospital General Metropolitano (24 horas)',
          rationale: 'Único servicio de urgencias 24h con ingreso sin escalones según guía local.',
          suggestedMode: 'transporte_publico',
          requiresExternalVerification: false,
        },
      ],
      nextQueriesForTools: ['Hospital General Metropolitano'],
      sourcesCited: ['servicios_urbanos_base.csv (fila 5)', 'guia_movilidad_accesibilidad.txt (fragmento 3)'],
    } as T;
  }
}

function createMinimalPdfBase64(text: string): string {
  const safeText = text.replace(/[()\\]/g, '');
  const streamContent = `BT /F1 12 Tf 72 720 Td (${safeText}) Tj ET`;
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(streamContent, 'utf-8')} >> stream\n${streamContent}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  ];

  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf-8'));
    body += `${obj}\n`;
  }
  const xrefPos = Buffer.byteLength(body, 'utf-8');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(body, 'utf-8').toString('base64');
}

async function withTempApp(
  options: { aiProvider?: AIProvider; geoService?: GeoService; copyBaseData?: boolean },
  fn: (baseUrl: string) => Promise<void>,
) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'movilidad-rag-'));
  if (options.copyBaseData) {
    const baseDir = path.resolve('data/knowledge');
    for (const file of ['servicios_urbanos_base.csv', 'guia_movilidad_accesibilidad.txt']) {
      await fs.copyFile(path.join(baseDir, file), path.join(tempDir, file));
    }
  }

  const { app } = createApp({
    aiProvider: options.aiProvider,
    geoService: options.geoService,
    knowledgeDir: tempDir,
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

test('GET /api/knowledge y GET /api/knowledge/search recuperan fragmentos propios con fuentes', async () => {
  await withTempApp({ copyBaseData: true }, async (baseUrl) => {
    const listRes = await fetch(`${baseUrl}/api/knowledge`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.sources.length, 2);

    const searchRes = await fetch(
      `${baseUrl}/api/knowledge/search?q=${encodeURIComponent('urgencias 24 horas rampa silla de ruedas')}`,
    );
    assert.equal(searchRes.status, 200);
    const searchBody = await searchRes.json();
    assert.ok(searchBody.matches.length > 0);
    assert.ok(searchBody.sources.length > 0);
  });
});

test('POST /api/knowledge/upload ingesta TXT, CSV y PDF válidos y rechaza formatos inválidos', async () => {
  await withTempApp({}, async (baseUrl) => {
    const txtRes = await fetch(`${baseUrl}/api/knowledge/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'ruta_nocturna.txt',
        textContent: 'La línea nocturna N1 conecta Estación Central con el Hospital Metropolitano cada 20 minutos.',
      }),
    });
    assert.equal(txtRes.status, 201);

    const pdfBase64 = createMinimalPdfBase64('Estacion Norte dispone de ascensor accesible para bicicletas y sillas.');
    const pdfRes = await fetch(`${baseUrl}/api/knowledge/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'boletin_estacion.pdf',
        contentBase64: pdfBase64,
      }),
    });
    assert.equal(pdfRes.status, 201);
    const pdfBody = await pdfRes.json();
    assert.equal(pdfBody.document.format, 'pdf');
    assert.ok(pdfBody.document.chunksCount >= 1);

    const ragRes = await fetch(`${baseUrl}/api/knowledge/search?q=${encodeURIComponent('ascensor bicicletas')}`);
    const ragBody = await ragRes.json();
    assert.ok(ragBody.matches.some((m: { fileName: string }) => m.fileName === 'boletin_estacion.pdf'));

    const badRes = await fetch(`${baseUrl}/api/knowledge/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'malware.exe', textContent: 'hola' }),
    });
    assert.equal(badRes.status, 400);
  });
});

test('GeoService consulta Nominatim, calcula ruta OSRM y usa fallback Haversine o reporta error externo', async () => {
  const mockFetch: FetchLike = async (input) => {
    const url = String(input);
    if (url.includes('nominatim.openstreetmap.org')) {
      if (url.includes('OrigenFallo')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      if (url.includes('Origen')) {
        return new Response(
          JSON.stringify([
            {
              display_name: 'Estación Central, Ciudad',
              lat: '4.6097',
              lon: '-74.0817',
              category: 'railway',
              type: 'station',
            },
          ]),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify([
          {
            display_name: 'Hospital General, Ciudad',
            lat: '4.6200',
            lon: '-74.0700',
            category: 'amenity',
            type: 'hospital',
          },
        ]),
        { status: 200 },
      );
    }

    if (url.includes('router.project-osrm.org')) {
      return new Response(
        JSON.stringify({
          code: 'Ok',
          routes: [{ distance: 1850, duration: 1320 }],
        }),
        { status: 200 },
      );
    }

    return new Response('Not found', { status: 404 });
  };

  const geoService = new GeoService({ fetchFn: mockFetch, minIntervalMs: 0 });
  const pinOk = await geoService.searchLocation('4.60970, -74.08170');
  assert.equal(pinOk.status, 'ok');
  assert.equal(pinOk.results[0].lat, 4.6097);
  assert.equal(pinOk.results[0].category, 'pinpoint');

  const searchOk = await geoService.searchLocation('Estación Origen');
  assert.equal(searchOk.status, 'ok');
  assert.equal(searchOk.results[0].lat, 4.6097);

  const routeOk = await geoService.calculateRoute({
    originQuery: 'Origen',
    destinationQuery: 'Hospital',
    profile: 'foot',
  });
  assert.equal(routeOk.status, 'ok');
  assert.equal(routeOk.distanceMeters, 1850);
  assert.equal(routeOk.durationMinutes, 22);
  assert.equal(routeOk.usedFallbackEstimate, false);

  // Fallback Haversine si OSRM falla
  const geoFallback = new GeoService({
    minIntervalMs: 0,
    fetchFn: async (input) => {
      const url = String(input);
      if (url.includes('router.project-osrm.org')) {
        throw new Error('OSRM timeout');
      }
      return mockFetch(input);
    },
  });
  const routeFallback = await geoFallback.calculateRoute({
    originQuery: 'Origen',
    destinationQuery: 'Hospital',
    profile: 'foot',
  });
  assert.equal(routeFallback.status, 'ok');
  assert.equal(routeFallback.usedFallbackEstimate, true);
  assert.ok((routeFallback.distanceMeters ?? 0) > 1000);

  // Fallo de Nominatim (503)
  await withTempApp({ geoService }, async (baseUrl) => {
    const errRes = await fetch(`${baseUrl}/api/geo/search?q=OrigenFallo`);
    assert.equal(errRes.status, 502);
    const errBody = await errRes.json();
    assert.equal(errBody.status, 'error');
    assert.match(errBody.error, /503/);
  });
});

test('GET /api/geo/reverse convierte coordenadas en dirección legible y valida parámetros', async () => {
  const geoService = new GeoService({
    minIntervalMs: 0,
    fetchFn: async (input) => {
      const url = String(input);
      if (url.includes('nominatim.openstreetmap.org/reverse')) {
        return new Response(
          JSON.stringify({
            display_name: 'Plaza de Bolívar, La Candelaria, Bogotá',
            lat: '4.5981',
            lon: '-74.0760',
            category: 'place',
            type: 'square',
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    },
  });

  await withTempApp({ geoService }, async (baseUrl) => {
    const badRes = await fetch(`${baseUrl}/api/geo/reverse?lat=abc&lon=-74`);
    assert.equal(badRes.status, 400);

    const okRes = await fetch(`${baseUrl}/api/geo/reverse?lat=4.5981&lon=-74.0760`);
    assert.equal(okRes.status, 200);
    const body = await okRes.json();
    assert.equal(body.status, 'ok');
    assert.match(body.place.displayName, /Plaza de Bolívar/);
  });
});

test('GET /api/geo/ip obtiene ubicación aproximada por IP pública y maneja fallos', async () => {
  const geoOk = new GeoService({
    minIntervalMs: 0,
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          success: true,
          latitude: 4.711,
          longitude: -74.0721,
          city: 'Bogotá',
          region: 'Bogotá D.C.',
          country: 'Colombia',
        }),
        { status: 200 },
      ),
  });

  await withTempApp({ geoService: geoOk }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/geo/ip`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.approximate, true);
    assert.match(body.place.displayName, /Bogotá/);
  });

  const geoFail = new GeoService({
    minIntervalMs: 0,
    fetchFn: async () => new Response('Error', { status: 503 }),
  });

  await withTempApp({ geoService: geoFail }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/geo/ip`);
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.equal(body.status, 'error');
  });
});

test('POST /api/cases/analyze inyecta fragmentos RAG y datos geográficos en el prompt del modelo', async () => {
  const captureProvider = new CaptureAIProvider();
  const geoService = new GeoService({
    minIntervalMs: 0,
    fetchFn: async (input) => {
      const url = String(input);
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(
          JSON.stringify([
            {
              display_name: 'Punto Urbano Referencia',
              lat: '4.61',
              lon: '-74.08',
              category: 'amenity',
              type: 'hospital',
            },
          ]),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ code: 'Ok', routes: [{ distance: 900, duration: 720 }] }),
        { status: 200 },
      );
    },
  });

  await withTempApp({ aiProvider: captureProvider, geoService, copyBaseData: true }, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/cases/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: 'Estoy en Estación Central con silla de ruedas y busco urgencias 24 horas después de las 19:00.',
        originQuery: 'Estación Central',
        destinationQuery: 'Hospital General',
        routeProfile: 'foot',
      }),
    });

    assert.equal(response.status, 200);
    const body = await response.json();

    assert.ok(captureProvider.lastInput);
    assert.match(captureProvider.lastInput.userPrompt, /\[FUENTES DOCUMENTALES PROPIAS \(RAG\)\]/);
    assert.match(captureProvider.lastInput.userPrompt, /\[DATOS GEOGRÁFICOS EXTERNOS \(OpenStreetMap\)\]/);
    assert.ok(body.ragSources.length > 0);
    assert.equal(body.geoContext.route.status, 'ok');
    assert.ok(body.analysis.sourcesCited.length > 0);
    assert.ok(body.traces.some((t: { toolsUsed: string[] }) => t.toolsUsed.includes('rag-retriever')));
  });
});
