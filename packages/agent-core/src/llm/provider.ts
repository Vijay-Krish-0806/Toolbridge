/**
 * The LLM port (ADR 0007). Core code depends on this interface, never on a vendor SDK.
 * Adapters: OpenAICompatibleProvider (Ollama today) and FakeProvider (tests).
 */
import type { GenerateRequest, GenerateResult, StreamEvent } from './types.js';

/** What the agent needs from any language model: one answer, or the same answer streamed. */
export interface LLMProvider {
  /** Returns the whole answer at once. */
  generate(request: GenerateRequest): Promise<GenerateResult>;
  /** Yields the answer as it is produced, ending with a `done` event. */
  stream(request: GenerateRequest): AsyncIterable<StreamEvent>;
}
