import { BadRequestException, type PipeTransform } from '@nestjs/common'
import { z, type ZodTypeAny } from 'zod'

/**
 * Validates and transforms a request part with a Zod schema (typically from @crowdchess/contracts).
 * The error lists paths and messages only; it never echoes the submitted values (see messageFor).
 */
export class ZodValidationPipe<S extends ZodTypeAny> implements PipeTransform<unknown, z.output<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.output<S> {
    const result = this.schema.safeParse(value)
    if (result.success) return result.data
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message: 'Validation failed',
      issues: result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: messageFor(issue) })),
    })
  }
}

/** Zod's default messages sometimes quote the received value (enums, literals); build our own. */
function messageFor(issue: z.ZodIssue): string {
  switch (issue.code) {
    case z.ZodIssueCode.invalid_type:
      return issue.received === 'undefined' ? 'Required' : `Expected ${issue.expected}`
    case z.ZodIssueCode.invalid_enum_value:
      return `Expected one of: ${issue.options.join(', ')}`
    case z.ZodIssueCode.invalid_literal:
      return 'Invalid value'
    case z.ZodIssueCode.unrecognized_keys:
      return 'Unrecognized field'
    case z.ZodIssueCode.invalid_union:
    case z.ZodIssueCode.invalid_union_discriminator:
      return 'Invalid value'
    case z.ZodIssueCode.too_small:
      return issue.inclusive ? `Must be at least ${String(issue.minimum)}` : `Must be greater than ${String(issue.minimum)}`
    case z.ZodIssueCode.too_big:
      return issue.inclusive ? `Must be at most ${String(issue.maximum)}` : `Must be less than ${String(issue.maximum)}`
    default:
      return issue.message
  }
}
