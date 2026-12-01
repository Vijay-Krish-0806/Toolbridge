/**
 * @toolbridge/retrieval: search over meaning, used for two different jobs.
 *
 * 1. TOOL SELECTION (ADR 0021, 0022): an API can have hundreds of tools, too many to send to the
 *    model every turn. tool-index.ts embeds each tool's text; tool-selector.ts picks the few that
 *    best match the user's request.
 * 2. KNOWLEDGE / RAG (ADR 0023, 0024): knowledge/ splits policy documents into chunks by heading
 *    and finds the passages that answer a question, so the agent can quote and cite them.
 *
 * Both use HYBRID search: a vector search (meaning) and a text search (exact words) run side by
 * side and are merged with Reciprocal Rank Fusion (rrf.ts). Vectors come from an EmbeddingProvider
 * port (Ollama today) and are cached by content (embedding-cache.ts). MongoDB Atlas Search holds
 * the indexes (vector-index.ts).
 */
export type { EmbeddingProvider } from './embedding/provider.js';
export { OllamaEmbeddingProvider, type OllamaEmbeddingOptions } from './embedding/ollama.js';
export { loadEmbeddingConfig, type EmbeddingConfig } from './config.js';
export { buildToolText } from './tool-text.js';
export { EmbeddingCache, embeddingKey } from './embedding-cache.js';
export { ToolIndex, type IndexScope, type ReindexSummary, type ToolMatch } from './tool-index.js';
export { connectKnowledgeIndex, connectToolIndex, type ConnectOptions } from './connect.js';
export { buildChunkText, chunkMarkdown, type KnowledgeChunk } from './knowledge/chunker.js';
export { loadKnowledgeDir } from './knowledge/load.js';
export {
  KNOWLEDGE_QUERY_INSTRUCTION,
  KnowledgeIndex,
  type KnowledgeMatch,
  type KnowledgeScope,
} from './knowledge/knowledge-index.js';
export {
  DEFAULT_SELECTOR,
  VectorToolSelector,
  selectFromMatches,
  type SelectorOptions,
  type VectorToolSelection,
} from './tool-selector.js';
