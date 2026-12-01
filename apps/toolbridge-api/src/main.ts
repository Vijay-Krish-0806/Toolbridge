/**
 * Entry point of the ToolBridge PLATFORM API (the HTTP side). Order matters:
 * 1. load and validate config (throws before anything starts if a variable is wrong),
 * 2. build the Nest app from AppModule (dependency injection wires every service),
 * 3. apply app-wide settings (bootstrap.ts), 4. listen on 127.0.0.1.
 * Agent runs are NOT executed here: they are queued and run by apps/toolbridge-worker (ADR 0034).
 *
 * `reflect-metadata` must be imported first: Nest reads constructor parameter types through it.
 */
import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config));
configureApp(app, config);
// On Ctrl+C / SIGTERM, Nest calls onApplicationShutdown hooks (close pools, stop workers).
app.enableShutdownHooks();

// 127.0.0.1 only: the platform API is not reachable from other machines on the network.
await app.listen(config.PLATFORM_PORT, '127.0.0.1');
console.log(`ToolBridge platform API on http://127.0.0.1:${String(config.PLATFORM_PORT)}`);
