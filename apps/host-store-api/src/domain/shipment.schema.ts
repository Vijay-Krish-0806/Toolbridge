/**
 * Mongoose schema: shipments (one per shipped order, with carrier and tracking number).
 */
import { Schema, type Types } from 'mongoose';

/** The allowed values (shipping carriers). One runtime array feeds the schema's `enum`, the DTO validators and Swagger. */
export const CARRIERS = ['ups', 'fedex', 'dhl', 'usps'] as const;
/** The same values as a TypeScript union, derived from the array so the two cannot drift. */
export type Carrier = (typeof CARRIERS)[number];

/** The allowed values (shipment states). One runtime array feeds the schema's `enum`, the DTO validators and Swagger. */
export const SHIPMENT_STATUSES = ['in_transit', 'delivered'] as const;
/** The same values as a TypeScript union, derived from the array so the two cannot drift. */
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

/**
 * There is no stored "delayed" flag. A shipment is delayed when it is still in transit
 * after its estimated delivery date, so callers must filter by date, as in a real API.
 */
export interface Shipment {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  carrier: Carrier;
  trackingNumber: string;
  status: ShipmentStatus;
  shippedAt: Date;
  estimatedDeliveryAt: Date;
  deliveredAt: Date | null;
}

/** The Mongoose schema for shipments: field types, required fields and enums, checked on every write. */
export const shipmentSchema = new Schema<Shipment>(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    carrier: { type: String, enum: CARRIERS, required: true },
    trackingNumber: { type: String, required: true, unique: true },
    status: { type: String, enum: SHIPMENT_STATUSES, required: true },
    shippedAt: { type: Date, required: true },
    estimatedDeliveryAt: { type: Date, required: true },
    deliveredAt: { type: Date, default: null },
  },
  { collection: 'shipments', versionKey: false },
);

shipmentSchema.index({ status: 1, estimatedDeliveryAt: 1 });
