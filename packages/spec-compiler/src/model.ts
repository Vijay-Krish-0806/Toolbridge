/**
 * The intermediate representation (IR) of an API: one small, predictable shape that every later
 * stage (tool generator, HTTP executor, MCP server) reads instead of raw OpenAPI.
 *
 * Everything here is plain JSON (no cycles), so it can be snapshotted, hashed and cached.
 *
 * Why an IR (ADR 0013)? OpenAPI allows many ways to say the same thing (path vs operation
 * parameters, `$ref`s, 3.0 vs 3.1, several content types). normalize.ts resolves those choices ONCE,
 * so the later stages each handle one simple shape. Compilers use the same idea: parse -> IR ->
 * generate.
 */

/** A JSON Schema fragment, kept as-is from the spec (3.0 or 3.1 dialect). */
export type JsonSchema = Record<string, unknown>;

/** The HTTP methods OpenAPI allows on a path item (lower case, as OpenAPI writes them). */
export type HttpMethod = 'get' | 'put' | 'post' | 'delete' | 'options' | 'head' | 'patch' | 'trace';

/** Where a parameter goes in the request: `/orders/{id}`, `?page=2`, a header, or a cookie. */
export type ParameterLocation = 'path' | 'query' | 'header' | 'cookie';

/** One request parameter, with its schema (for example `{ name: 'page', in: 'query', ... }`). */
export interface Parameter {
  name: string;
  in: ParameterLocation;
  required: boolean;
  description?: string;
  deprecated: boolean;
  schema: JsonSchema;
}

/** The request body of a write (POST/PUT/PATCH), reduced to one chosen content type. */
export interface RequestBody {
  required: boolean;
  description?: string;
  /** The one content type we picked (JSON preferred), plus every type the spec offered. */
  contentType: string;
  availableContentTypes: string[];
  schema: JsonSchema;
}

/** One documented response of an operation (status, and the body schema if it has one). */
export interface Response {
  /** HTTP status code as written in the spec, for example "200", "4XX" or "default". */
  status: string;
  description: string;
  contentType?: string;
  schema?: JsonSchema;
}

/** One security requirement: every scheme listed must be satisfied together (AND). */
export type SecurityRequirement = Record<string, string[]>;

/** How a client proves who it is to the API: a bearer token, an API key in a header, ... */
export interface SecurityScheme {
  type: string;
  description?: string;
  /** http schemes: "bearer", "basic", ... */
  scheme?: string;
  bearerFormat?: string;
  /** apiKey schemes: where the key goes and under which name. */
  in?: string;
  name?: string;
}

/**
 * One API endpoint (a method on a path), for example `GET /orders/{number}`. Each operation
 * usually becomes one tool for the model (tools/generate.ts).
 */
export interface Operation {
  /** Stable id: the spec's operationId, or "METHOD /path" when it has none. */
  id: string;
  operationId?: string;
  method: HttpMethod;
  path: string;
  summary?: string;
  description?: string;
  deprecated: boolean;
  tags: string[];
  /** Path-level and operation-level parameters merged; the operation wins on (in, name). */
  parameters: Parameter[];
  requestBody?: RequestBody;
  responses: Response[];
  /** Effective security: the operation's own, else the document default. Any one entry (OR) is enough; [] means public. */
  security: SecurityRequirement[];
}

/** The whole API after normalizing: its metadata, auth schemes and every operation. */
export interface ApiModel {
  title: string;
  version: string;
  openapiVersion: string;
  servers: string[];
  securitySchemes: Record<string, SecurityScheme>;
  operations: Operation[];
  /**
   * Targets of `$ref`s left in place because they are part of a cycle (for example a tree node
   * that contains child nodes), keyed by the ref string such as "#/components/schemas/Node".
   */
  schemas: Record<string, JsonSchema>;
}

/** Something the compiler skipped or could not fully understand, reported instead of crashing. */
export interface CompileWarning {
  /** Operation id the warning belongs to, if any. */
  operation?: string;
  message: string;
}

/** What normalize() returns: the IR plus anything it had to skip, so the caller can show it. */
export interface NormalizeResult {
  model: ApiModel;
  warnings: CompileWarning[];
}
