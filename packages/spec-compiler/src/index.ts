/**
 * @toolbridge/spec-compiler: turns an OpenAPI 3.x spec into tools an agent can call. It works
 * like a small compiler, in stages:
 *
 *   load.ts       read + validate the spec (file, URL or upload), safely (no external $refs)
 *   normalize.ts  OpenAPI -> ApiModel, the intermediate representation (model.ts, ADR 0013)
 *   tools/*       ApiModel + overrides -> ToolDefinition[] (names, flat argument schemas, safety,
 *                 risk, HTTP bindings; ADR 0014)
 *   compile.ts    the whole pipeline behind a content-addressed cache (cache.ts, hash.ts, ADR 0017)
 *   diff.ts       compares two API versions and flags breaking changes
 *
 * Everything except load.ts and FileCache is PURE (no I/O), which is why the golden snapshot
 * tests can pin the output exactly.
 */
export type * from './model.js';
export { loadSpec, SpecLoadError, type LoadOptions, type OpenApi3Document } from './load.js';
export { normalize } from './normalize.js';
export type * from './tools/types.js';
export { compileTools } from './tools/generate.js';
export {
  parseOverrides,
  OverridesError,
  type Overrides,
  type OperationOverride,
  type MergeRule,
} from './tools/overrides.js';
export { TOOL_NAME_PATTERN } from './tools/naming.js';
export { parseSpec, validateSpec } from './load.js';
export { canonicalJson, contentHash, sha256 } from './hash.js';
export { FileCache, MemoryCache, type CompileCache, type CompiledSpec } from './cache.js';
export {
  compileSpec,
  COMPILER_VERSION,
  type CompileSpecOptions,
  type CompileSpecResult,
} from './compile.js';
export {
  diffModels,
  type Change,
  type OperationChange,
  type OperationRef,
  type SpecDiff,
} from './diff.js';
