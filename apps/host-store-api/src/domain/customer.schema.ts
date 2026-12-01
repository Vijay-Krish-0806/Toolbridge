/**
 * Mongoose schema: customers (shoppers; they do not log in to this API).
 */
import { Schema, type Types } from 'mongoose';

/** The allowed values (customer loyalty tiers). One runtime array feeds the schema's `enum`, the DTO validators and Swagger. */
export const CUSTOMER_TIERS = ['standard', 'gold'] as const;
/** The same values as a TypeScript union, derived from the array so the two cannot drift. */
export type CustomerTier = (typeof CUSTOMER_TIERS)[number];

/** A postal address (embedded in the customer, not its own collection). */
export interface Address {
  line1: string;
  city: string;
  postalCode: string;
  country: string;
}

/** A shopper. */
export interface Customer {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone: string;
  tier: CustomerTier;
  address: Address;
  /** Free text written by staff or the customer. Untrusted: may contain prompt-injection text. */
  notes: string;
  createdAt: Date;
}

const addressSchema = new Schema<Address>(
  {
    line1: { type: String, required: true },
    city: { type: String, required: true },
    postalCode: { type: String, required: true },
    country: { type: String, required: true },
  },
  { _id: false },
);

/** The Mongoose schema for customers: field types, required fields and enums, checked on every write. */
export const customerSchema = new Schema<Customer>(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    phone: { type: String, required: true },
    tier: { type: String, enum: CUSTOMER_TIERS, required: true },
    address: { type: addressSchema, required: true },
    notes: { type: String, default: '' },
    createdAt: { type: Date, required: true },
  },
  { collection: 'customers', versionKey: false },
);
