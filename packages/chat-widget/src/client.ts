/**
 * The run API client the widget uses (Step 7.0, U1b). No DOM here: only fetch, so the same code
 * runs in a browser and in Node (src/demo/check.ts drives it against the real stack).
 *
 * Three rules from the run API (docs/run-events.md):
 * - the session token goes in the `Authorization` header, never in a URL;
 * - the stream is replayable: after any disconnect, reconnect with `Last-Event-ID: <last seq>`
 *   and the server sends exactly the missed events;
 * - session tokens are short-lived, so a fresh one is asked for before the old one expires.
 */
import type { RunEvent } from '@toolbridge/run-events';

import { SseParser } from './sse.js';

/** What the host's own server returns from its "give me a ToolBridge session" endpoint. */
export interface SessionToken {
  token: string;
  /** ISO time. */
  expiresAt: string;
}

/** Asks the HOST's server for a session token (the host's backend holds the API key, never us). */
export type GetToken = () => Promise<SessionToken>;

/** A refusal from the run API, with its status (401, 403, 404, 422, ...). */
export class RunApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'RunApiError';
  }
}

/** Renew a token this long before it expires. */
const RENEW_MS = 60_000;
/** Reconnect delays after a dropped stream: 1 s, 2 s, 4 s, then every 10 s. */
const BACKOFF_MS = [1000, 2000, 4000, 10_000];

/** A run that was accepted, and the conversation it belongs to. */
export interface StartedRun {
  runId: string;
  conversationId: string;
}

/** The widget's HTTP client for the run API: start runs, follow their events, decide approvals. Caches the session token and renews it shortly before it expires. */
export class RunClient {
  private cached: SessionToken | undefined;

  constructor(
    private readonly apiBase: string,
    private readonly getToken: GetToken,
  ) {}

  /**
   * Starts a run for the signed-in user and returns its id and its conversation's. With
   * `conversationId` it continues that conversation; without it a new one starts. A saved
   * conversation that is gone for this user (404: for example someone else signed in on this
   * browser, or the role changed) is dropped and a new one started, not shown as an error.
   */
  async startRun(message: string, conversationId?: string): Promise<StartedRun> {
    try {
      return await this.postRun(message, conversationId);
    } catch (error) {
      const gone = error instanceof RunApiError && error.status === 404;
      if (!gone || conversationId === undefined) throw error;
      return this.postRun(message);
    }
  }

  /** POST /runs once, with or without a conversation id. */
  private async postRun(message: string, conversationId?: string): Promise<StartedRun> {
    const response = await this.request('/runs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message, ...(conversationId !== undefined && { conversationId }) }),
    });
    return (await response.json()) as StartedRun;
  }

  /**
   * Decides an approval card as the signed-in user. ToolBridge has the last word: 403 when this
   * person may not approve it, 409 when someone already decided it. Never retried: a lost answer is
   * shown as an error, and a second click then gets the 409.
   */
  async decide(approvalId: string, decision: 'approve' | 'reject'): Promise<void> {
    await this.request(`/approvals/${encodeURIComponent(approvalId)}/${decision}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
  }

  /**
   * Follows a run's events from after `after` until `run_finished`, calling `onEvent` for each in
   * order, and returns the last one. A dropped connection is retried with the last sequence
   * number, so no event is lost or repeated; `signal` stops following (the run itself goes on).
   */
  async follow(
    runId: string,
    onEvent: (event: RunEvent) => void,
    options: { after?: number; signal?: AbortSignal } = {},
  ): Promise<RunEvent> {
    let last = options.after ?? 0;
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await this.request(`/runs/${encodeURIComponent(runId)}/events`, {
          headers: { 'last-event-id': String(last) },
          ...(options.signal && { signal: options.signal }),
        });
        const finished = await this.read(response, (event) => {
          last = event.seq;
          attempt = 0;
          onEvent(event);
        });
        if (finished) return finished;
      } catch (error) {
        // A refusal (404, 403, 422) or our own stop is final; a network error is retried.
        if (options.signal?.aborted || (error instanceof RunApiError && error.status !== 401)) {
          throw error;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, BACKOFF_MS[Math.min(attempt, 3)]));
    }
  }

  /** Reads one stream until it closes; returns `run_finished` if it came. */
  private async read(
    response: Response,
    onEvent: (event: RunEvent) => void,
  ): Promise<RunEvent | undefined> {
    if (!response.body) return undefined;
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    const parser = new SseParser();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return undefined;
      for (const block of parser.push(value)) {
        // Check the version on the raw JSON first: a future schema version is skipped, not misread.
        const raw = JSON.parse(block.data) as { v?: unknown };
        if (raw.v !== 1) continue;
        const event = raw as RunEvent;
        onEvent(event);
        if (event.type === 'run_finished') {
          await reader.cancel();
          return event;
        }
      }
    }
  }

  /** One authorized request; a 401 drops the cached token so the next attempt gets a new one. */
  private async request(path: string, init: RequestInit): Promise<Response> {
    const token = await this.token();
    const response = await fetch(`${this.apiBase}${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}` },
    });
    if (response.ok) return response;
    if (response.status === 401) this.cached = undefined;
    const body = (await response.json().catch(() => ({}))) as { message?: unknown };
    const message = typeof body.message === 'string' ? body.message : response.statusText;
    throw new RunApiError(response.status, message);
  }

  /** A token that is good for at least another minute. */
  private async token(): Promise<string> {
    if (!this.cached || Date.parse(this.cached.expiresAt) - Date.now() < RENEW_MS) {
      this.cached = await this.getToken();
    }
    return this.cached.token;
  }
}
