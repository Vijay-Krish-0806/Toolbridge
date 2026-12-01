/**
 * Provider-neutral message and tool types. The agent loop speaks only these;
 * each adapter translates them to and from its own wire format.
 */

/** A JSON Schema object describing a tool's arguments. */
export type JsonSchema = Record<string, unknown>;

/**
 * A tool as the MODEL sees it in the request: name, description, argument schema. (Not the same
 * type as spec-compiler's ToolDefinition, which also carries HTTP bindings, safety and risk.)
 */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchema;
}

/**
 * A tool call requested by the model. `arguments` stays the raw JSON string the model wrote:
 * small models sometimes emit invalid JSON, and the caller must be able to send that error back.
 */
export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

/** Instructions from us (the system prompt). The model treats them as its rules. */
export interface SystemMessage {
  role: 'system';
  content: string;
}

/** What the person typed. */
export interface UserMessage {
  role: 'user';
  content: string;
}

/** What the model said: answer text, tool calls, or both. */
export interface AssistantMessage {
  role: 'assistant';
  content: string;
  toolCalls: ToolCall[];
}

/** The result of running a tool, linked to the call that asked for it. */
export interface ToolResultMessage {
  role: 'tool';
  toolCallId: string;
  content: string;
}

/** Any message in a conversation; `role` is the discriminant that tells them apart. */
export type ChatMessage = SystemMessage | UserMessage | AssistantMessage | ToolResultMessage;

/** One call to the model: the conversation so far and the tools it may use. */
export interface GenerateRequest {
  messages: ChatMessage[];
  tools?: ToolDefinition[];
  /** Aborts the request (for example a run's time limit or a cancel, Step 4.4a). */
  signal?: AbortSignal;
  /**
   * Step 4.6: most tokens the model may write in THIS call. The adapter sends the smaller of
   * this and its own configured limit, so a run's token budget can shrink a call, never grow it.
   */
  maxOutputTokens?: number;
  /**
   * Step 4.7: `off` asks a thinking model to answer directly. For small internal calls (the
   * conversation summary), where thinking would use up the whole output. Unset = server default.
   */
  reasoning?: 'off';
}

/** Why the model stopped. Don't use it to detect tool calls: check `message.toolCalls` instead. */
export type FinishReason = 'stop' | 'tool_calls' | 'length' | 'other';

/** Tokens read (the prompt) and written (the answer) by one model call: what it costs. */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

/** The model's complete reply to one GenerateRequest. */
export interface GenerateResult {
  message: AssistantMessage;
  finishReason: FinishReason;
  /** Missing when the server does not report token counts. */
  usage?: Usage;
}

/**
 * Events from a streamed generation. Text arrives in pieces. Each tool call arrives once, whole,
 * after the adapter has joined its pieces. `done` always comes last and carries the full result.
 * `reasoning-delta` is the model's "thinking" text, for display only: it is never part of the
 * answer and is not sent back to the model.
 */
export type StreamEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'reasoning-delta'; text: string }
  | { type: 'tool-call'; toolCall: ToolCall }
  | { type: 'done'; result: GenerateResult };
