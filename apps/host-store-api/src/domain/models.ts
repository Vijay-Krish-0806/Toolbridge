/**
 * The list of every Mongoose model of the host store, in one place.
 */
import type { Connection } from 'mongoose';
import { auditEventSchema } from './audit-event.schema.js';
import { couponSchema } from './coupon.schema.js';
import { customerSchema } from './customer.schema.js';
import { idempotencySchema } from './idempotency.schema.js';
import { inventorySchema } from './inventory.schema.js';
import { orderSchema } from './order.schema.js';
import { productSchema } from './product.schema.js';
import { refundSchema } from './refund.schema.js';
import { shipmentSchema } from './shipment.schema.js';
import { userSchema } from './user.schema.js';

/**
 * Model names and schemas in one list, shared by the seed script and the NestJS modules,
 * so both always register the same models under the same names.
 */
export const MODEL = {
  Product: { name: 'Product', schema: productSchema },
  Inventory: { name: 'Inventory', schema: inventorySchema },
  Customer: { name: 'Customer', schema: customerSchema },
  Coupon: { name: 'Coupon', schema: couponSchema },
  Order: { name: 'Order', schema: orderSchema },
  Shipment: { name: 'Shipment', schema: shipmentSchema },
  Refund: { name: 'Refund', schema: refundSchema },
  User: { name: 'User', schema: userSchema },
  AuditEvent: { name: 'AuditEvent', schema: auditEventSchema },
  Idempotency: { name: 'Idempotency', schema: idempotencySchema },
} as const;

/**
 * Registers every model on one connection (not the global mongoose default). Used by the seed.
 * Names and schemas come from MODEL, so the seed and the API cannot register them differently.
 */
export function registerModels(connection: Connection) {
  return {
    users: connection.model(MODEL.User.name, MODEL.User.schema),
    products: connection.model(MODEL.Product.name, MODEL.Product.schema),
    inventory: connection.model(MODEL.Inventory.name, MODEL.Inventory.schema),
    customers: connection.model(MODEL.Customer.name, MODEL.Customer.schema),
    coupons: connection.model(MODEL.Coupon.name, MODEL.Coupon.schema),
    orders: connection.model(MODEL.Order.name, MODEL.Order.schema),
    shipments: connection.model(MODEL.Shipment.name, MODEL.Shipment.schema),
    refunds: connection.model(MODEL.Refund.name, MODEL.Refund.schema),
    auditEvents: connection.model(MODEL.AuditEvent.name, MODEL.AuditEvent.schema),
    idempotency: connection.model(MODEL.Idempotency.name, MODEL.Idempotency.schema),
  };
}

/** The typed models registerModels returns. */
export type HostModels = ReturnType<typeof registerModels>;
