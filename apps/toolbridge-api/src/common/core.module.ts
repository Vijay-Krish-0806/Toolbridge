/**
 * The bottom layer of the platform's Nest modules, plus the INJECTION TOKENS used across the app.
 *
 * Why Symbols as tokens: Nest normally finds a provider by its class. A plain value (the config
 * object) or an interface (KeyProvider) has no class at run time, so it is registered under a
 * unique Symbol and injected with `@Inject(TOKEN)`.
 */
import { Global, Module, type DynamicModule } from '@nestjs/common';
import { SafeHttpClient } from '@toolbridge/agent-core';

import type { PlatformConfig } from '../config.js';
import { LocalKeyProvider } from '../crypto/key-provider.js';

/** The validated PlatformConfig. */
export const PLATFORM_CONFIG = Symbol('PLATFORM_CONFIG');
/** The SSRF-safe HTTP client for every outbound call. */
export const OUTBOUND_HTTP = Symbol('OUTBOUND_HTTP');
/** The master-key holder for envelope encryption (ADR 0020). */
export const KEY_PROVIDER = Symbol('KEY_PROVIDER');
/** The tool index: tool vectors per tenant and spec (ADR 0021). */
export const TOOL_INDEX = Symbol('TOOL_INDEX');
/** The knowledge index: policy passages per tenant and API (ADR 0054). */
export const KNOWLEDGE_INDEX = Symbol('KNOWLEDGE_INDEX');
/** LangGraph's store for long-term memories (Step 4.7). */
export const MEMORY_STORE = Symbol('MEMORY_STORE');
/** The model agent runs call (an LLMProvider from agent-core). */
export const AGENT_LLM = Symbol('AGENT_LLM');

/**
 * App-wide providers:
 * - the validated config;
 * - the SSRF-safe HTTP client for every outbound call (fetching specs, calling tenant APIs). Its
 *   private-address allowlist comes only from platform config, never from tenants;
 * - the key provider holding the master key(s) for envelope encryption. The only place the
 *   master key enters the app.
 */
@Global()
@Module({})
export class CoreModule {
  /** Built from an already-validated config, so nothing below reads process.env directly. */
  static register(config: PlatformConfig): DynamicModule {
    return {
      module: CoreModule,
      providers: [
        { provide: PLATFORM_CONFIG, useValue: config },
        {
          provide: OUTBOUND_HTTP,
          useValue: new SafeHttpClient({
            allowPrivateHosts: config.PLATFORM_ALLOW_PRIVATE_HOSTS,
            maxResponseBytes: config.MAX_SPEC_BYTES,
          }),
        },
        {
          provide: KEY_PROVIDER,
          useValue: new LocalKeyProvider(
            config.PLATFORM_MASTER_KEY_VERSION,
            config.PLATFORM_MASTER_KEY,
            config.PLATFORM_PREVIOUS_MASTER_KEYS,
          ),
        },
      ],
      exports: [PLATFORM_CONFIG, OUTBOUND_HTTP, KEY_PROVIDER],
    };
  }
}
