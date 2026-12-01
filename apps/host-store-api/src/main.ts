/**
 * Entry point of the HOST STORE API: the demo back-office API of a small online shop (Phase 1).
 * It plays the role of a customer's existing app: ToolBridge only ever sees it through its
 * OpenAPI spec (served at /docs/json and exported to specs/host-store.json) and over HTTP.
 * `reflect-metadata` must be imported first: Nest reads constructor parameter types through it.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { configureApp, createOpenApiDocument } from './bootstrap.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const app = await NestFactory.create(AppModule.register(config));
configureApp(app);
app.enableShutdownHooks();
SwaggerModule.setup('docs', app, () => createOpenApiDocument(app), {
  jsonDocumentUrl: 'docs/json',
});

// 127.0.0.1 only: the API is not reachable from other machines on the network.
await app.listen(config.PORT, '127.0.0.1');
console.log(`Host Store API on http://127.0.0.1:${String(config.PORT)} (docs at /docs)`);
