/**
 * @toolbridge/shared: tiny helpers that more than one package needs and that belong to none of
 * them. Keep it small: if a helper has a clear home (agent-core, policy, ...), it goes there.
 *
 * This file is a "barrel": the package's public API. Other packages import from
 * `@toolbridge/shared`, never from a file inside it, so files here can move without breaking them.
 */
export { assertNever } from './assert-never.js';
