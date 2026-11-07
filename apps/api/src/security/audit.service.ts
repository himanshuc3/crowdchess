import { Injectable, Logger } from '@nestjs/common'

/** Field names that must never be written to the log, whatever a caller passes. */
const FORBIDDEN = /token|secret|password|authorization|cookie|code|key|state/i

/**
 * Security-relevant events, one structured log line each: `audit <event> {"field":"value"}`.
 * Callers pass identifiers and reasons, never credentials; as a second line of defence, fields
 * whose names look like credentials are dropped and long values are truncated.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit')

  record(event: string, fields: Record<string, string | number | boolean | null | undefined> = {}): void {
    const safe: Record<string, string | number | boolean | null> = {}
    for (const [name, value] of Object.entries(fields)) {
      if (value === undefined || FORBIDDEN.test(name)) continue
      safe[name] = typeof value === 'string' ? value.slice(0, 200) : value
    }
    this.logger.warn(`audit ${event} ${JSON.stringify(safe)}`)
  }
}
