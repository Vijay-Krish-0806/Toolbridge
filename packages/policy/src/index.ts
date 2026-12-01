/**
 * @toolbridge/policy: the platform's security rules as PURE functions (no I/O, no clock).
 *
 * - policy.ts    the policy file format (roles, allow/deny patterns, approval rules) and its parser.
 * - decide.ts    RBAC: may this role use this tool? Deny by default, deny wins (ADR 0026).
 * - approvals.ts which writes wait for a person, and who may approve (ADR 0031, 0047).
 * - injection.ts a best-effort detector for instruction-like text in tool data (ADR 0047).
 *
 * Dependency direction: agent-core defines small "ports" (ToolAuthorizer, ApprovalPolicy) and
 * never imports this package. The apps (toolbridge-api, toolbridge-worker) build the real objects
 * here and plug them in. This is the Ports and Adapters (hexagonal) pattern: the core stays free
 * of policy details, and the rules stay testable on their own.
 */
export {
  parsePolicy,
  policySchema,
  type ApprovalLevel,
  type ApprovalRule,
  type Policy,
  type RoleRules,
} from './policy.js';
export {
  approvalFor,
  batchApproval,
  createApprovalPolicy,
  type BatchApproval,
  type CallApproval,
  type CallToCheck,
  type Exposure,
} from './approvals.js';
export {
  createAuthorizer,
  decide,
  matches,
  type AccessDecision,
  type Principal,
} from './decide.js';
export { findInstructions, type InjectionFlag } from './injection.js';
