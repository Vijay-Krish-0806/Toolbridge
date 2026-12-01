/**
 * The heart of the worker: runs one leg of an agent run with agent-core's LangGraph engine and
 * records the outcome (run record, events, usage, approval card).
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  type AgentEvent,
  type AgentRunOutcome,
  answerSources,
  continueAgentRun,
  durableRunState,
  type LLMProvider,
  resumeAgentRun,
  startAgentRun,
  storeAgentSystemPrompt,
} from '@toolbridge/agent-core';
import type { MongoSaver } from '@toolbridge/checkpoint-mongo';
import { type Model, Types } from 'mongoose';

import { AGENT_LLM, PLATFORM_CONFIG } from '../common/core.module.js';
import { mongooseCollection } from '../common/mongoose-collection.js';
import { TenantScoped } from '../common/tenant-scoped.js';
import { type Approval, MODEL, type Run } from '../domain/models.js';
import { EventLog } from '../events/event-log.js';
import { EventSink } from '../events/event-sink.js';
import { CHECKPOINTER } from '../platform.module.js';
import type { RunJob } from '../runs/run-queue.js';
import { RunToolsService } from '../runs/run-tools.js';
import { SpecsService } from '../specs/specs.service.js';
import type { PlatformConfig } from '../config.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import { UsageLedger } from '../usage/usage-ledger.js';

/**
 * Runs ONE leg of a run on a worker (Step 4.4a), and writes how it ended to the run record.
 *
 * A leg can be delivered more than once: BullMQ gives AT-LEAST-ONCE delivery (a worker that dies
 * mid-leg loses its lock, and another worker gets the same job). So a leg never assumes it is the
 * first attempt. It reads where the run stands from its checkpoints and picks the right call:
 * - no checkpoint yet -> start; stopped half-way -> continue from the last checkpoint;
 * - a resume job on a run paused on ITS card -> resume with the decision;
 * - anything else (already paused on a later card, already finished) -> just record that.
 * A write that had already started in the lost attempt is refused by the audit guard, not
 * repeated (see AuditLog.started).
 */
@Injectable()
export class RunExecutor {
  private readonly logger = new Logger(RunExecutor.name);

  constructor(
    @InjectModel(MODEL.Run.name) private readonly runModel: Model<Run>,
    @InjectModel(MODEL.Approval.name) private readonly approvalModel: Model<Approval>,
    @Inject(AGENT_LLM) private readonly llm: LLMProvider,
    @Inject(CHECKPOINTER) private readonly checkpointer: MongoSaver,
    private readonly specs: SpecsService,
    private readonly runTools: RunToolsService,
    private readonly events: EventLog,
    private readonly usage: UsageLedger,
    private readonly conversations: ConversationsService,
    @Inject(PLATFORM_CONFIG) private readonly config: PlatformConfig,
  ) {}

  /**
   * Runs the leg until the run pauses or ends, or `signal` aborts it (time limit, cancel). An
   * abort or any other failure throws; the caller (RunWorker) decides between retry and failed.
   */
  async executeLeg(job: RunJob, signal: AbortSignal): Promise<void> {
    const tenantId = new Types.ObjectId(job.tenantId);
    const run = await this.runs(tenantId).findOne({ _id: job.runId });
    if (!run || run.status !== 'running') return; // a stale or duplicate job: nothing to do
    if (run.cancelRequested) {
      await this.end(tenantId, run._id, 'cancelled', 'Cancelled.');
      return;
    }

    const card =
      job.kind === 'resume'
        ? await this.approvals(tenantId).findOne({ _id: new Types.ObjectId(job.approvalId) })
        : null;
    const spec = await this.specs.requireSpec(tenantId, run.specId.toHexString());
    const { knowledge, ...tools } = await this.runTools.build(tenantId, spec, {
      runId: run._id,
      principal: run.principal,
      message: run.message,
      ...(card && {
        approval: { ...card, approverId: job.kind === 'resume' ? job.decision.approverId : '' },
      }),
      credential: {
        mode: run.credentialMode,
        requesterSession: run.requesterSession,
        approverSession: card?.approverSession ?? null,
      },
    });
    // The leg's progress goes to the event log; every event is written before the leg ends,
    // also when it throws, so a later run_finished never gets a smaller number than its text.
    const sink = new EventSink(this.events, tenantId, run._id);
    // Every finished model call becomes a usage row (Step 4.6), also in a leg that later fails.
    const meter = this.usage.meterFor(tenantId, run._id);
    const leg = {
      ...tools,
      llm: this.llm,
      checkpointer: this.checkpointer,
      runId: run._id,
      signal,
      // The cap was fixed when the run started (RUN_MAX_TOKENS, or less when the tenant's budget
      // was nearly used). It counts the run's checkpointed totals, so it spans every leg.
      limits: {
        maxRunTokens: run.tokenCap ?? this.config.RUN_MAX_TOKENS,
        // Step 4.7: every prompt stays inside the context window.
        maxPromptTokens: this.config.maxPromptTokens,
        maxHistoryTokens: this.config.CONVERSATION_HISTORY_TOKENS,
      },
      onEvent: (event: AgentEvent) => {
        sink.onEvent(event);
        meter.onEvent(event);
      },
    };
    try {
      await this.runLeg(job, run, card, leg, sink, knowledge);
    } finally {
      await Promise.all([sink.flush(), meter.flush()]);
    }
  }

  /** Picks start, continue or resume from the checkpoint, then records the outcome. */
  private async runLeg(
    job: RunJob,
    run: Run,
    card: Approval | null,
    leg: Omit<Parameters<typeof continueAgentRun>[0], never>,
    sink: EventSink,
    knowledge: boolean,
  ): Promise<void> {
    const state = await durableRunState(this.checkpointer, run._id);
    let outcome: AgentRunOutcome;
    if (state.status === 'new') {
      const history = await this.conversations.historyFor(run.tenantId, run);
      outcome = await startAgentRun({
        ...leg,
        ...(history && { history }),
        messages: [
          {
            role: 'system',
            content: storeAgentSystemPrompt({
              knowledge,
              memory: leg.memory !== undefined,
            }),
          },
          { role: 'user', content: run.message },
        ],
      });
    } else if (state.status === 'unfinished') {
      outcome = await continueAgentRun(leg);
    } else if (
      job.kind === 'resume' &&
      state.status === 'waiting_for_approval' &&
      card !== null &&
      sameCalls(state.request.calls, card.calls)
    ) {
      outcome = await resumeAgentRun({ ...leg, decision: job.decision });
    } else {
      // Already paused on another card, or already finished: an earlier attempt got this far.
      outcome = state;
    }
    await this.record(run, outcome, sink, knowledge);
  }

  /**
   * Ends a run that is still `running` with a final status and reason, and writes its last
   * event. Conditional, so it never overwrites (or announces twice) a run that already ended.
   */
  async end(
    tenantId: Types.ObjectId,
    runId: string,
    status: 'failed' | 'cancelled',
    reason: string,
  ): Promise<void> {
    const changed = await this.runs(tenantId).updateOne(
      { _id: runId, status: 'running' },
      { status, error: reason, updatedAt: new Date() },
    );
    if (changed === 0) return;
    this.logger.warn(`Run ${runId} ${status}: ${reason}`);
    await this.events.append(tenantId, runId, {
      type: 'run_finished',
      data: { status, error: reason },
    });
  }

  /**
   * Writes a leg's outcome. A pause creates the approval card HERE, outside the graph (the
   * graph's approval node must stay side-effect free). A retried leg that sees the same pause
   * reuses the open card instead of creating a second one.
   */
  private async record(
    run: Run,
    outcome: AgentRunOutcome,
    sink: EventSink,
    knowledge: boolean,
  ): Promise<void> {
    const { tenantId, _id: runId } = run;
    const now = new Date();
    if (outcome.status === 'waiting_for_approval') {
      const { level, requesterId, calls, exposure, flagged } = outcome.request;
      const open = await this.approvals(tenantId).findOne({ runId, status: 'pending' });
      const card =
        open ??
        (await this.approvals(tenantId).insertOne({
          runId,
          specId: run.specId,
          status: 'pending',
          level,
          requesterId,
          calls,
          exposure,
          flagged,
          approverId: null,
          approverSession: null,
          reason: null,
          decidedAt: null,
          createdAt: now,
        }));
      const paused = await this.runs(tenantId).updateOne(
        { _id: runId, status: 'running' },
        { status: 'waiting_for_approval', approvalId: card._id, updatedAt: now },
      );
      if (paused > 0) {
        sink.push({
          type: 'approval_required',
          data: {
            approvalId: card._id.toHexString(),
            level: card.level,
            calls: card.calls.map((c) => ({
              callId: c.id,
              tool: c.name,
              arguments: c.arguments,
              level: c.level,
              reason: c.reason,
            })),
            ...(card.exposure && { exposure: card.exposure }),
            ...(card.flagged && { flagged: card.flagged }),
          },
        });
      }
      return;
    }
    const { answer, stopReason, usage, summaryUpdate, exposure } = outcome.result;
    // Before the run is marked completed: that frees the conversation for its next message, which
    // must already see the new summary and exposure.
    await this.conversations.saveExposure(tenantId, run, exposure ?? 'seen');
    if (summaryUpdate) await this.conversations.saveSummary(tenantId, run, summaryUpdate);
    const completed = await this.runs(tenantId).updateOne(
      { _id: runId, status: 'running' },
      { status: 'completed', answer, stopReason, usage, updatedAt: now },
    );
    if (completed > 0) {
      // Only with OUR search on the menu: a tenant's own tool of that name proves nothing.
      const checked = knowledge ? answerSources(outcome.result.messages, answer) : undefined;
      sink.push({
        type: 'run_finished',
        data: {
          status: 'completed',
          answer,
          stopReason,
          ...(checked && { sources: checked.sources }),
          ...(checked?.warning !== undefined && { sourceWarning: checked.warning }),
        },
      });
    }
  }

  /** This tenant's runs, through TenantScoped, which adds tenantId to every query (see common/tenant-scoped.ts). */
  private runs(tenantId: Types.ObjectId): TenantScoped<Run> {
    return new TenantScoped(mongooseCollection(this.runModel), tenantId);
  }

  /** This tenant's approval cards, through TenantScoped, which adds tenantId to every query (see common/tenant-scoped.ts). */
  private approvals(tenantId: Types.ObjectId): TenantScoped<Approval> {
    return new TenantScoped(mongooseCollection(this.approvalModel), tenantId);
  }
}

/** True when a paused turn is the one a card was made for (same call ids, in order). */
function sameCalls(a: { id: string }[], b: { id: string }[]): boolean {
  return a.length === b.length && a.every((call, i) => call.id === b[i]?.id);
}
