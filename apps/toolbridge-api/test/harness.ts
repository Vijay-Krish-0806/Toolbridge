/**
 * Shared setup for the platform's end-to-end tests: boots the real API (and, where needed, a
 * worker with a scripted model) against the Docker MongoDB and Redis, with fixed test-only keys,
 * and offers helpers to create tenants, upload the host spec and policy, and mint sessions.
 * The required security tests (tenant isolation, encryption, RBAC, idempotency, approvals, SSRF,
 * dev login) all build on it.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { LLMProvider } from '@toolbridge/agent-core';
import mongoose from 'mongoose';
import request, { type Response } from 'supertest';

import { loadConfig, type PlatformConfig } from '../src/config.js';

// Classes with NestJS decorators are loaded from dist/, compiled by tsc (which emits decorator
// metadata). Vitest's own TypeScript transform cannot compile them. Types still come from src/.
type AppModuleFile = typeof import('../src/app.module.js');
type BootstrapFile = typeof import('../src/bootstrap.js');
type WorkerFile = typeof import('../src/worker/index.js');
/** What supertest accepts as the app under test (Node's HTTP server here). */
export type App = Parameters<typeof request>[0];

const fromDist = async <T>(file: string): Promise<T> =>
  (await import(new URL(`../dist/${file}`, import.meta.url).href)) as T;

/** A fixed test-only admin key, so the tests never depend on the developer's real key. */
export const ADMIN_KEY = 'e2e-admin-key-0123456789-abcdefghijklmnop';

/** Fixed test-only master keys (base64 of 32 bytes), for encryption and rotation tests. */
export const MASTER_KEY_V1 = Buffer.alloc(32, 1).toString('base64');
export const MASTER_KEY_V2 = Buffer.alloc(32, 2).toString('base64');
/** A fixed test-only session signing key (Step 4.4b). */
export const SESSION_KEY = Buffer.alloc(32, 3).toString('base64');

/** The host store spec, used as every tenant's sample API. */
export function hostSpec(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(new URL('../../../specs/host-store.json', import.meta.url), 'utf8'),
  ) as Record<string, unknown>;
}

/** The host store overrides file (hides plumbing, merges lookups, sets risk). */
export function hostOverrides(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(new URL('../../../specs/host-store.overrides.json', import.meta.url), 'utf8'),
  ) as Record<string, unknown>;
}

/** The host store role policy (owner, support, warehouse, plus approval rules). */
export function hostPolicy(): Record<string, unknown> {
  return JSON.parse(
    readFileSync(new URL('../../../specs/host-store.policy.json', import.meta.url), 'utf8'),
  ) as Record<string, unknown>;
}

export interface Harness {
  app: INestApplication;
  http: App;
  config: PlatformConfig;
  /** The in-process worker, when the harness was started with a scripted model. */
  worker: INestApplicationContext | undefined;
  /** Stops the worker (waiting for its legs) and then the API. */
  stop(): Promise<void>;
}

/** Test settings every e2e process shares; `env` in startHarness can override each one. */
export function testEnv(): Record<string, string | undefined> {
  return {
    ...process.env,
    PLATFORM_MONGO_DB: 'toolbridge_e2e',
    PLATFORM_ADMIN_KEY: ADMIN_KEY,
    PLATFORM_ALLOW_PRIVATE_HOSTS: 'localhost',
    MAX_SPECS_PER_TENANT: '3',
    MAX_SPEC_BYTES: String(512 * 1024),
    SPEC_FETCH_TIMEOUT_MS: '2000',
    PLATFORM_MASTER_KEY: MASTER_KEY_V1,
    PLATFORM_MASTER_KEY_VERSION: 'v1',
    PLATFORM_PREVIOUS_MASTER_KEYS: '',
    PLATFORM_SESSION_KEY: SESSION_KEY,
    PLATFORM_ENV: 'test',
    // One queue per test process: test files never take each other's jobs. Kept across a
    // restart inside the same file, as a real deployment keeps its prefix.
    RUN_QUEUE_PREFIX: `e2e-${String(process.pid)}`,
    // A dead worker's job is taken over after about 2 s instead of 30 s.
    WORKER_LOCK_MS: '2000',
    // Generous limits, so suites that start many runs never trip them by accident; the rate
    // limit test sets its own.
    RATE_RUNS_PER_MINUTE: '10000',
    RATE_TOOL_CALLS_PER_SECOND: '10000',
    // Prices the scripted model ("fake") as well as the local one, so workers start.
    LLM_PRICE_FILE: fileURLToPath(new URL('./fixtures/llm-prices.json', import.meta.url)),
  };
}

/**
 * Boots the real app in-process on an empty e2e database (never your development data), with
 * small limits so each one can be hit: 3 specs per tenant, 512 KB bodies, a 2 s fetch timeout,
 * and only "localhost" allowed to resolve to a private address.
 * `env` overrides settings (for example the master key); `keepDatabase` restarts on the same data;
 * `llm` replaces the real model and also starts an in-process worker that runs legs with it.
 */
export async function startHarness(
  env: Record<string, string> = {},
  options: { keepDatabase?: boolean; llm?: LLMProvider } = {},
): Promise<Harness> {
  const config = loadConfig({ ...testEnv(), ...env });
  const connection = await mongoose
    .createConnection(config.MONGO_URI, { dbName: config.PLATFORM_MONGO_DB })
    .asPromise();
  try {
    if (!options.keepDatabase) await connection.dropDatabase();
  } finally {
    await connection.close();
  }

  const { AppModule } = await fromDist<AppModuleFile>('app.module.js');
  const { configureApp } = await fromDist<BootstrapFile>('bootstrap.js');
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config), {
    logger: false,
  });
  configureApp(app, config);
  await app.init();
  let worker: INestApplicationContext | undefined;
  if (options.llm) {
    const { WorkerModule } = await fromDist<WorkerFile>('worker/index.js');
    worker = await NestFactory.createApplicationContext(
      WorkerModule.register(config, { llm: options.llm }),
      { logger: false },
    );
  }
  return {
    app,
    http: app.getHttpServer() as App,
    config,
    worker,
    stop: async () => {
      await worker?.close();
      await app.close();
    },
  };
}

/** Creates a tenant through the admin API; returns its id and first API key. */
export async function createTenant(http: App, name: string): Promise<{ id: string; key: string }> {
  const response = await request(http)
    .post('/admin/tenants')
    .set('authorization', `Bearer ${ADMIN_KEY}`)
    .send({ name })
    .expect(201);
  const created = body<{ tenant: { id: string }; apiKey: string }>(response);
  return { id: created.tenant.id, key: created.apiKey };
}

/**
 * Mints a session token for a host user, as the host's backend does with its tenant API key.
 * The spec must have a policy that defines `role`.
 */
export async function mintSession(
  http: App,
  apiKey: string,
  specId: string,
  userId: string,
  role = 'support',
): Promise<string> {
  const response = await request(http)
    .post('/sessions')
    .set('authorization', `Bearer ${apiKey}`)
    .send({ specId, userId, role })
    .expect(201);
  return body<{ token: string }>(response).token;
}

/** Typed access to a JSON response body. */
export function body<T>(response: Response & { body: T }): T {
  const value: unknown = response.body; // supertest types the body as any
  return value as T;
}
