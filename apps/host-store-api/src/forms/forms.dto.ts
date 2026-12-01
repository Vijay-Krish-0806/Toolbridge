/**
 * Shapes of a dynamic form: fields, their types, allowed values and lookups.
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** The kinds of form field a client must know how to render. */
export const FIELD_TYPES = ['string', 'integer', 'enum', 'array'] as const;
/** The same values as a TypeScript union. */
export type FieldType = (typeof FIELD_TYPES)[number];

/** How a client finds valid values for a field (an endpoint to call), instead of a fixed list. */
export class LookupDto {
  @ApiProperty({ example: 'GET' })
  method!: string;

  @ApiProperty({ description: 'Endpoint that lists valid values.', example: '/customers?search=' })
  path!: string;

  @ApiProperty({ description: 'Field of each result to use as the value.', example: '_id' })
  valueField!: string;
}

/** One field of a form: name, type, whether it is required, and its options or lookup. */
export class FormFieldDto {
  @ApiProperty({ example: 'couponCode' })
  name!: string;

  @ApiProperty({ example: 'Coupon code' })
  label!: string;

  @ApiProperty({ enum: FIELD_TYPES })
  type!: FieldType;

  @ApiProperty()
  required!: boolean;

  @ApiProperty({ example: 'Only coupons usable right now are listed.' })
  description!: string;

  @ApiPropertyOptional({ type: [String], description: 'Allowed values, for enum fields.' })
  options?: string[];

  @ApiPropertyOptional({ description: 'Minimum value or item count.' })
  min?: number;

  @ApiPropertyOptional({ description: 'Maximum value, length or item count.' })
  max?: number;

  @ApiPropertyOptional({ type: LookupDto, description: 'Where to find valid values.' })
  lookup?: LookupDto;

  @ApiPropertyOptional({
    type: () => [FormFieldDto],
    description: 'For array fields: the fields of each item.',
  })
  itemFields?: FormFieldDto[];
}

/** Where the filled-in form is sent. */
class SubmitDto {
  @ApiProperty({ example: 'POST' })
  method!: string;

  @ApiProperty({ example: '/orders' })
  path!: string;
}

/** A whole form: its fields and where to submit it. */
export class FormDto {
  @ApiProperty({ example: 'order.create' })
  formId!: string;

  @ApiProperty({ example: 'Create an order' })
  title!: string;

  @ApiProperty({ type: SubmitDto, description: 'Send the filled-in fields as JSON here.' })
  submit!: SubmitDto;

  @ApiProperty({ format: 'date-time', description: 'Options are valid as of this time.' })
  generatedAt!: string;

  @ApiProperty({ type: [FormFieldDto] })
  fields!: FormFieldDto[];
}
