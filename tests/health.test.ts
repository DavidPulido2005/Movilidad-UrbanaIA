import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/server.ts';

test('GET /api/health responde estado operativo', async () => {
  const { app } = createApp();
  const server = app.listen(0);

  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);
    assert.equal(response.status, 200);

    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.service, 'movilidad-urbana-ia');
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});

test('GET /api/architecture expone las 8 capas requeridas en Fase 1', async () => {
  const { app } = createApp();
  const server = app.listen(0);

  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/architecture`);
    assert.equal(response.status, 200);

    const body = await response.json();
    assert.ok(body.phase);
    assert.equal(body.components.length, 8);
    assert.ok(body.scope.inScope.length >= 3);
    assert.ok(body.users.length >= 2);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});
