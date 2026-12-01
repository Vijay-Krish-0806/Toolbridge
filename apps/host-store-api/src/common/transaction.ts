/**
 * The one way command services open a MongoDB transaction. Same as `connection.transaction`, plus:
 * when the request carries an idempotency key, its answer is stored as the LAST step of the same
 * transaction (see idempotency/idempotency-scope.ts). The route's result is the answer, because
 * every write route returns what its command service returns.
 */
import type { ClientSession, Connection } from 'mongoose';

import { idempotencyScope } from '../idempotency/idempotency-scope.js';

/**
 * Runs `work` in a transaction and completes the request's idempotency key with its result.
 * Before -> after: a keyed POST /refunds -> one commit holding the refund, the order's new
 * refundCommittedCents, the audit event AND the key's stored answer.
 * Mongoose may re-run the callback on a transient error; that is safe, since it all aborts together.
 */
export function transaction<T>(
  connection: Connection,
  work: (session: ClientSession) => Promise<T>,
): Promise<T> {
  return connection.transaction(async (session) => {
    const result = await work(session);
    await idempotencyScope.getStore()?.complete(result, session);
    return result;
  });
}
