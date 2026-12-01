/**
 * @toolbridge/agent-core: the agent itself, with no web server and no database driver.
 *
 * Folders, from the bottom up:
 *   llm/       the LLMProvider PORT and its adapters (any OpenAI-compatible server, a fake for
 *              tests), plus token pricing. Core code never imports a vendor SDK (ADR 0007).
 *   tools/     Tool, ToolRegistry and ToolExecutor: validate arguments, check access, retry,
 *              time out, circuit-break, audit and cache every tool call (ADR 0008, 0040, 0041).
 *   openapi/   turns compiled spec tools into callable Tools: build the HTTP request, add auth,
 *              block SSRF, shape the result (ADR 0015, 0016).
 *   host-api/  the hand-written host-store tools from Phase 1 (kept as a reference/baseline).
 *   agent/     the agent: a ReAct loop. `loop.ts` is the framework-free baseline (ADR 0009);
 *              `graph/` is the LangGraph engine used in production (ADR 0025), which adds
 *              approvals (pause/resume), budgets, conversation memory and citations.
 *   logging/   structured run logs.
 *   scripts/   CLIs for checks and experiments (not exported).
 *
 * PORTS this package defines and the apps fill in: LLMProvider, ToolSelector, ToolAuthorizer,
 * ApprovalPolicy, ToolAuditor, ToolResultCache, KnowledgeSearcher, AuthProvider. That is why
 * agent-core has no MongoDB code: the apps pass in objects that implement these interfaces.
 * (package.json does list policy and retrieval: only the CLIs in scripts/ import them, because a
 * CLI wires up a whole local agent, the same job the apps do. Nothing exported here uses them.)
 */
export type * from './llm/types.js';
export type { LLMProvider } from './llm/provider.js';
export { OpenAICompatibleProvider, type OpenAICompatibleOptions } from './llm/openai-compatible.js';
export { FakeProvider } from './llm/fake-provider.js';
export { loadLLMConfig, type LLMConfig } from './config.js';
export { loadHostApiConfig, type HostApiConfig } from './config.js';
export { defineTool, type Tool, type ToolContext, type SafetyClass } from './tools/tool.js';
export { ToolRegistry } from './tools/registry.js';
export {
  ToolExecutor,
  type ToolResult,
  type ToolExecutorOptions,
  type RunOptions,
  type RetryEvent,
} from './tools/executor.js';
export {
  hashArguments,
  type AuditedCall,
  type AuditOutcome,
  type ToolAuditor,
  CredentialUnavailableError,
  WriteAlreadyStartedError,
} from './tools/audit.js';
export {
  CircuitBreaker,
  type CircuitBreakerOptions,
  type CircuitState,
} from './tools/circuit-breaker.js';
export type { CacheableCall, CacheLookup, ToolResultCache } from './tools/result-cache.js';
export { ToolExecutionError, type ToolError, type ToolErrorCode } from './tools/errors.js';
export { HostApiClient, type HostApiOptions } from './host-api/client.js';
export { createHostStoreTools } from './host-api/tools.js';
export { runAgent } from './agent/loop.js';
export {
  continueAgentRun,
  durableRunState,
  resumeAgentRun,
  runAgentGraph,
  startAgentRun,
  type AgentRunOutcome,
  type DurableRunState,
  type DurableRunInput,
  type ResumeRunInput,
} from './agent/graph/run-graph.js';
export { type Exposure, type FlaggedCall, worseExposure } from './agent/exposure.js';
export {
  approvalDecisionSchema,
  type ApprovalDecision,
  type ApprovalLevel,
  type ApprovalPolicy,
  type ApprovalRequest,
  type PendingCall,
} from './agent/approval.js';
export { ENGINES, parseEngineName, type AgentEngine, type EngineName } from './agent/engines.js';
export type {
  AgentEvent,
  AgentLimits,
  AgentRunInput,
  AgentRunResult,
  AgentUsage,
  StopReason,
} from './agent/run-types.js';
export type { ConversationHistory, ConversationTurn, SummaryUpdate } from './agent/conversation.js';
export {
  createMemorySaveTool,
  MEMORY_SAVE_TOOL,
  quotedSentences,
  type MemorySaveOptions,
} from './tools/memory-tool.js';
export {
  createKnowledgeTool,
  KNOWLEDGE_TOOL_NAME,
  type KnowledgePassage,
  type KnowledgeSearcher,
} from './tools/knowledge-tool.js';
export { answerSources, type AnswerSources } from './agent/citations.js';
export { MIN_CALL_OUTPUT_TOKENS } from './agent/budget.js';
export {
  costMicroUsd,
  parsePriceTable,
  priceOf,
  type ModelPrice,
  type PriceTable,
} from './llm/pricing.js';
export { STORE_AGENT_SYSTEM_PROMPT, storeAgentSystemPrompt } from './agent/system-prompt.js';
export type { SelectOptions, ToolSelection, ToolSelector } from './agent/tool-selector.js';
export type { AccessDecision, Principal, RunAccess, ToolAuthorizer } from './agent/access.js';
export { createOpenApiTools, type OpenApiToolsOptions } from './openapi/generated-tools.js';
export {
  applyAuth,
  StaticCredentials,
  TokenLogin,
  type AuthProvider,
  type TokenLoginOptions,
} from './openapi/auth.js';
export {
  SafeHttpClient,
  isBlockedAddress,
  type SafeHttpClientOptions,
  type HttpResponse,
} from './openapi/http-client.js';
export { buildRequest, selectVariant, type HttpRequest } from './openapi/request.js';
