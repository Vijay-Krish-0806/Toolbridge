/**
 * Carries the current request's idempotency key from the interceptor down to the write's
 * transaction, so the stored answer is saved IN THE SAME TRANSACTION as the change (ADR 0040,
 * amendment of 2026-12-01).
 *
 * Why: before, the answer was stored after the route returned. A crash in between left the key
 * `in_progress` for its whole 24 hours, so every retry got 409 although the write had happened.
 * Now the change and its stored answer commit together or not at all.
 *
 * AsyncLocalStorage (Node built-in) is a value that follows one chain of async calls, like a
 * thread-local in other languages. The interceptor sets it around the route; the command service's
 * transaction reads it, without the key being passed through every method signature.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import type { ClientSession } from 'mongoose';

/** What a write needs to complete the current request's key inside its own transaction. */
export interface IdempotencyScope {
  /** Marks the key completed with this answer, in the given transaction. */
  complete(body: unknown, session: ClientSession): Promise<void>;
}

/** Set by IdempotencyInterceptor for keyed write requests; empty otherwise. */
export const idempotencyScope = new AsyncLocalStorage<IdempotencyScope>();
