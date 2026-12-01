/**
 * A Nest INTERCEPTOR wraps a route handler: it runs code before the handler and can change or
 * replace its result (here: replay a stored answer). It uses RxJS Observables because that is
 * how Nest passes a handler's result through interceptors.
 */
import { createHash } from 'node:crypto';

import {
  type CallHandler,
  ConflictException,
  type ExecutionContext,
  HttpException,
  Injectable,
  type NestInterceptor,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Model } from 'mongoose';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants.js';
import { catchError, from, map, type Observable, of, switchMap, throwError } from 'rxjs';

import type { AuthUser } from '../auth/auth.decorators.js';
import type { IdempotencyRecord } from '../domain/idempotency.schema.js';
import { MODEL } from '../domain/models.js';
import { type IdempotencyScope, idempotencyScope } from './idempotency-scope.js';

/** The request header. The same name Stripe and the IETF draft use. */
export const IDEMPOTENCY_HEADER = 'idempotency-key';
/** Methods that may change data; GET and HEAD never need a key. */
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** A key is 1 to 200 safe characters (letters, digits, _ . : -), so it can never inject anything. */
const KEY_PATTERN = /^[\w.:-]{1,200}$/;
/** How long a key is remembered: 24 hours. */
const TTL_MS = 24 * 60 * 60 * 1000;

/** The request fields we read (kept small, instead of depending on Express's types). */
interface HttpRequest {
  method: string;
  originalUrl: string;
  body: unknown;
  headers: Record<string, string | string[] | undefined>;
  user?: AuthUser;
}
/** The response methods we call. */
interface HttpResponse {
  statusCode: number;
  status(code: number): HttpResponse;
  setHeader(name: string, value: string): void;
}

/**
 * IDEMPOTENCY KEYS for every write route (Step 4.5, ADR 0040). A client that may send the same
 * write twice (a retry after a timeout, a worker that died before it saw the answer) sends an
 * `Idempotency-Key` header; the first request does the work, every repeat gets the stored answer.
 *
 * 1. Reserve: insert `{ key, requestHash, state: 'in_progress' }`. The insert is atomic (unique
 *    id), so of two requests arriving together exactly one wins.
 * 2. The winner runs the route and stores the status and body (2xx and 4xx; a 5xx is not
 *    stored, so the client may try again). A successful write stores it inside its own
 *    transaction (common/transaction.ts), so a crash cannot leave a done write `in_progress`.
 * 3. A repeat with the same body gets the stored answer (header `Idempotent-Replayed: true`);
 *    while the first is still running, 409 (try again shortly); a different body, 422.
 * Keys are per user and live 24 hours. Requests without the header work as before.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    @InjectModel(MODEL.Idempotency.name) private readonly model: Model<IdempotencyRecord>,
    private readonly reflector: Reflector,
  ) {}

  /** Runs around every route: no key (or a read) -> straight through; otherwise reserve, run once, store, replay. */
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const req = http.getRequest<HttpRequest>();
    const res = http.getResponse<HttpResponse>();
    const header = req.headers[IDEMPOTENCY_HEADER];
    const key = Array.isArray(header) ? header[0] : header;
    // Only authenticated writes: a key is scoped to the user who sent it.
    if (!key || !WRITE_METHODS.has(req.method) || !req.user) return next.handle();
    if (!KEY_PATTERN.test(key)) {
      return throwError(
        () => new UnprocessableEntityException('Idempotency-Key: 1 to 200 of [A-Za-z0-9_.:-].'),
      );
    }
    const userId = req.user.id;
    const id = sha256(`${userId}\n${key}`);
    const requestHash = sha256(
      `${req.method}\n${req.originalUrl}\n${JSON.stringify(req.body ?? null)}`,
    );

    return from(this.reserve(id, userId, requestHash)).pipe(
      switchMap((existing) => {
        if (existing) return this.replay(existing, requestHash, res);
        // The route's own status (201 for POST, or its @HttpCode): Nest sets it on the response
        // only when it replies, after this interceptor, so it is read from the route metadata.
        const status =
          this.reflector.get<number | undefined>(HTTP_CODE_METADATA, context.getHandler()) ??
          (req.method === 'POST' ? 201 : 200);
        // The scope lets the route's transaction store the answer as part of its own commit
        // (common/transaction.ts). Nest binds the handler to the async context of this call, so
        // the route sees the scope.
        const scope: IdempotencyScope = {
          complete: (body, session) => this.finish(id, status, body, session),
        };
        return idempotencyScope
          .run(scope, () => next.handle())
          .pipe(
            // Only the ROUTE's errors are handled here: this catchError comes before the store step
            // below, so a failure while storing never drops a reservation whose write committed.
            catchError((error: unknown) => {
              const status = error instanceof HttpException ? error.getStatus() : 500;
              // A client error is an answer too (the same request would fail the same way);
              // a server error is not, so the reservation is dropped and a retry may succeed.
              // Only an `in_progress` one: a key the route's transaction completed stays.
              const settle =
                status < 500 && error instanceof HttpException
                  ? this.finish(id, status, error.getResponse())
                  : this.model.deleteOne({ _id: id, state: 'in_progress' }).exec();
              return from(settle).pipe(switchMap(() => throwError(() => error)));
            }),
            // Stored BEFORE the answer leaves, so a repeat right after it already finds the result.
            // Usually already done inside the route's transaction; this also covers a route without
            // one, and stores the exact body the route returned.
            switchMap((body: unknown) => from(this.finish(id, status, body)).pipe(map(() => body))),
          );
      }),
    );
  }

  /** Reserves the key; returns the existing record when someone already holds it. */
  private async reserve(
    id: string,
    userId: string,
    requestHash: string,
  ): Promise<IdempotencyRecord | null> {
    const now = new Date();
    try {
      await this.model.create({
        _id: id,
        userId,
        requestHash,
        state: 'in_progress',
        statusCode: null,
        body: null,
        createdAt: now,
        expiresAt: new Date(now.getTime() + TTL_MS),
      });
      return null;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 11000)) throw error;
      return this.model.findById(id).lean<IdempotencyRecord>().exec();
    }
  }

  /** The answer for a repeated key. */
  private replay(
    record: IdempotencyRecord,
    requestHash: string,
    res: HttpResponse,
  ): Observable<unknown> {
    if (record.requestHash !== requestHash) {
      return throwError(
        () =>
          new UnprocessableEntityException(
            'This Idempotency-Key was already used for a different request.',
          ),
      );
    }
    if (record.state === 'in_progress' || record.statusCode === null) {
      // Retry-After marks this conflict as "ask again shortly", unlike a business conflict.
      res.setHeader('retry-after', '1');
      return throwError(
        () => new ConflictException('A request with this Idempotency-Key is still in progress.'),
      );
    }
    res.setHeader('idempotent-replayed', 'true');
    if (record.statusCode >= 400) {
      return throwError(() => new HttpException(record.body as object, record.statusCode ?? 500));
    }
    res.status(record.statusCode);
    return of(record.body);
  }

  /**
   * Stores the final status and body under the key, so repeats can be answered from it. With a
   * `session`, the update is part of that transaction and commits only if the write does.
   */
  private async finish(
    id: string,
    statusCode: number,
    body: unknown,
    session?: ClientSession,
  ): Promise<void> {
    await this.model
      .updateOne({ _id: id }, { $set: { state: 'completed', statusCode, body } }, { session })
      .exec();
  }
}

/** SHA-256 of a text, as hex. */
function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}
