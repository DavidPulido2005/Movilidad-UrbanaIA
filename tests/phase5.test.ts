import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AIInput, AIProvider } from '../src/ai/provider.ts';
import { createApp } from '../src/server.ts';

class ChatStubAIProvider implements AIProvider {
  readonly name = 'gemini-chat-stub';
  readonly model = 'gemini-3.5-flash-lite';
  promptsReceived: string[] = [];

  async generateStructuredJson<T = Record<string, unknown>>(input: AIInput): Promise<T> {
    this.promptsReceived.push(input.userPrompt);

    // Primera llamada: análisis inicial del caso
    if (input.userPrompt.includes('Analiza el siguiente caso de movilidad')) {
      return {
        validationStatus: 'valid',
        needsClarification: false,
        issues: [],
        clarificationQuestions: [],
        summary: 'Se recomienda el Hospital General Metropolitano (24h, sin escalones).',
        mobilityProfile: {
          originHint: 'Estación Central',
          destinationOrService: 'Hospital General Metropolitano',
          serviceCategory: 'salud',
          preferredModes: ['transporte_publico'],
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
            title: 'Hospital General Metropolitano',
            rationale: 'Urgencias 24h y acceso sin escalones.',
            suggestedMode: 'transporte_publico',
            requiresExternalVerification: false,
          },
        ],
        nextQueriesForTools: [],
        sourcesCited: ['servicios_urbanos_base.csv (fila 5)'],
      } as T;
    }

    // Llamadas siguientes: chat contextual
    const turnNumber = this.promptsReceived.length - 1;
    return {
      answer:
        turnNumber === 1
          ? 'Según servicios_urbanos_base.csv, el Hospital General Metropolitano atiende 24 horas.'
          : 'Como preguntaste antes sobre el horario, sigue siendo 24 horas; el tiempo exacto de espera en sala no está verificado en las fuentes.',
      sourcesCited: ['servicios_urbanos_base.csv (fila 5)'],
      unverifiedNotes:
        turnNumber === 1
          ? []
          : ['Tiempo actual de espera en sala de urgencias no consta en los documentos.'],
    } as T;
  }
}

async function withTempPhase5Server(
  aiProvider: AIProvider,
  fn: (baseUrl: string) => Promise<void>,
) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'movilidad-p5-'));
  const baseDir = path.resolve('data/knowledge');
  for (const file of ['servicios_urbanos_base.csv', 'guia_movilidad_accesibilidad.txt']) {
    await fs.copyFile(path.join(baseDir, file), path.join(tempDir, file));
  }

  const { app } = createApp({ aiProvider, knowledgeDir: tempDir, storagePath: null });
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

test('GET /api/endpoints y GET /apis.html exponen la página y el catálogo real de APIs', async () => {
  await withTempPhase5Server(new ChatStubAIProvider(), async (baseUrl) => {
    const apiRes = await fetch(`${baseUrl}/api/endpoints`);
    assert.equal(apiRes.status, 200);
    const apiBody = await apiRes.json();
    assert.ok(apiBody.internalEndpoints.some((e: { path: string }) => e.path === '/api/cases/:id/chat'));
    assert.ok(apiBody.internalEndpoints.some((e: { requiresConfirmation: boolean }) => e.requiresConfirmation));
    assert.ok(apiBody.externalApis.length >= 2);

    const htmlRes = await fetch(`${baseUrl}/apis.html`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Catálogo de APIs/);
  });
});

test('POST /api/cases/:id/chat mantiene historial, usa datos del caso/RAG y marca notas no verificadas', async () => {
  const provider = new ChatStubAIProvider();
  await withTempPhase5Server(provider, async (baseUrl) => {
    const analyzeRes = await fetch(`${baseUrl}/api/cases/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: 'Estoy en silla de ruedas y busco urgencias médicas después de las 19:00.',
      }),
    });
    assert.equal(analyzeRes.status, 200);
    const caseRecord = await analyzeRes.json();

    // Primer turno de chat
    const chat1Res = await fetch(`${baseUrl}/api/cases/${caseRecord.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '¿Atiende las 24 horas?' }),
    });
    assert.equal(chat1Res.status, 200);
    const chat1 = await chat1Res.json();
    assert.match(chat1.assistantMessage.content, /24 horas/);

    // Segundo turno: el prompt debe incluir el historial del primer turno
    const chat2Res = await fetch(`${baseUrl}/api/cases/${caseRecord.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '¿Cuánto demora la espera en sala?' }),
    });
    assert.equal(chat2Res.status, 200);
    const chat2 = await chat2Res.json();
    assert.ok(chat2.assistantMessage.unverifiedNotes.length > 0);
    assert.match(provider.promptsReceived[2], /¿Atiende las 24 horas\?/);

    const historyRes = await fetch(`${baseUrl}/api/cases/${caseRecord.id}/chat`);
    assert.equal(historyRes.status, 200);
    const historyBody = await historyRes.json();
    assert.equal(historyBody.messages.length, 4);

    // Validaciones 400 y 404
    const emptyMsgRes = await fetch(`${baseUrl}/api/cases/${caseRecord.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '   ' }),
    });
    assert.equal(emptyMsgRes.status, 400);

    const notFoundRes = await fetch(`${baseUrl}/api/cases/case-inexistente/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Hola' }),
    });
    assert.equal(notFoundRes.status, 404);
  });
});
