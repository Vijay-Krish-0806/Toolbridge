/**
 * Coupon writes: create and deactivate (owner only), each with an audit record.
 */
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model, type Connection } from 'mongoose';
import { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../auth/auth.decorators.js';
import { Clock } from '../common/clock.js';
import { isDuplicateKey, notFoundOrConflict } from '../common/errors.js';
import type { Coupon } from '../domain/coupon.schema.js';
import { MODEL } from '../domain/models.js';
import type { CreateCouponDto } from './coupons.dto.js';
import { transaction } from '../common/transaction.js';

/** Coupon writes, each in a transaction with its audit record. */
@Injectable()
export class CouponCommandsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(MODEL.Coupon.name) private readonly coupons: Model<Coupon>,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /** Creates a coupon. Expiry must be in the future and a percent at most 100; a taken code is 409. */
  async create(dto: CreateCouponDto, actor: AuthUser): Promise<void> {
    const now = this.clock.now();
    const expiresAt = new Date(dto.expiresAt);
    if (expiresAt <= now) throw new BadRequestException('expiresAt must be in the future.');
    if (dto.kind === 'percent' && dto.value > 100) {
      throw new BadRequestException('A percent coupon cannot take off more than 100%.');
    }
    try {
      await transaction(this.connection, async (session) => {
        const [coupon] = await this.coupons.create(
          [
            {
              code: dto.code,
              kind: dto.kind,
              value: dto.value,
              active: true,
              expiresAt,
              maxUses: dto.maxUses ?? null,
              timesUsed: 0,
              createdAt: now,
            },
          ],
          { session },
        );
        if (!coupon) throw new Error('Coupon insert returned nothing');
        await this.audit.record(
          actor,
          { action: 'coupon.create', targetType: 'coupon', targetId: coupon.code },
          session,
        );
      });
    } catch (error) {
      if (isDuplicateKey(error)) throw new ConflictException(`Coupon ${dto.code} already exists.`);
      throw error;
    }
  }

  /** Switches an active coupon off (only if still active: a conditional update). Unknown -> 404, already off -> 409. */
  deactivate(code: string, actor: AuthUser): Promise<void> {
    const upper = code.toUpperCase();
    return transaction(this.connection, async (session) => {
      const coupon = await this.coupons
        .findOneAndUpdate(
          { code: upper, active: true },
          { $set: { active: false } },
          { session, returnDocument: 'after' },
        )
        .lean()
        .exec();
      if (!coupon) {
        const found = await this.coupons.findOne({ code: upper }).session(session).lean().exec();
        throw notFoundOrConflict(
          found && { status: 'already inactive' },
          `Coupon ${upper}`,
          'Nothing to change.',
        );
      }
      await this.audit.record(
        actor,
        { action: 'coupon.deactivate', targetType: 'coupon', targetId: upper },
        session,
      );
    });
  }
}
