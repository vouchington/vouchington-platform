export interface DnsClock {
  setTimeout(callback: () => void, milliseconds: number): ReturnType<typeof setTimeout>
  clearTimeout(timer: ReturnType<typeof setTimeout>): void
}

export interface DnsRetryOptions {
  /** Applies to each attempt. Defaults to 5 seconds. */
  timeoutMs?: number
  /** Extra attempts after a timeout. Defaults to 2. */
  retries?: number
  clock?: DnsClock
}

export interface DnsTxtResolverOptions extends DnsRetryOptions {
  lookup: (hostname: string) => Promise<string[][]>
}

export interface MxRecord {
  exchange: string
  priority: number
}

export interface DnsMxResolverOptions extends DnsRetryOptions {
  lookup: (hostname: string) => Promise<MxRecord[]>
}

/** Base of every error this package creates for a failed DNS lookup, whatever the record type. */
export class DnsLookupError extends Error {
  constructor(message = 'DNS lookup failed', options?: ErrorOptions) {
    super(message, options)
    this.name = 'DnsLookupError'
  }
}

export class DnsTxtLookupError extends DnsLookupError {
  constructor(message = 'DNS TXT lookup failed', options?: ErrorOptions) {
    super(message, options)
    this.name = 'DnsTxtLookupError'
  }
}

export class DnsTimeoutError extends DnsTxtLookupError {
  constructor(options?: ErrorOptions) {
    super('DNS TXT lookup timed out', options)
    this.name = 'DnsTimeoutError'
  }
}

export class DnsMxLookupError extends DnsLookupError {
  constructor(message = 'DNS MX lookup failed', options?: ErrorOptions) {
    super(message, options)
    this.name = 'DnsMxLookupError'
  }
}

export class DnsMxTimeoutError extends DnsMxLookupError {
  constructor(options?: ErrorOptions) {
    super('DNS MX lookup timed out', options)
    this.name = 'DnsMxTimeoutError'
  }
}

interface LookupErrors {
  Failure: new (message?: string, options?: ErrorOptions) => DnsLookupError
  Timeout: new () => DnsLookupError
}

const TXT_ERRORS: LookupErrors = { Failure: DnsTxtLookupError, Timeout: DnsTimeoutError }
const MX_ERRORS: LookupErrors = { Failure: DnsMxLookupError, Timeout: DnsMxTimeoutError }

const systemClock: DnsClock = { setTimeout, clearTimeout }

export async function resolveTxtRecords(
  hostname: string,
  options: DnsTxtResolverOptions,
): Promise<string[]> {
  const records = await lookupWithRetry(TXT_ERRORS, () => options.lookup(hostname), options)
  return records.map((chunks) => chunks.join(''))
}

/** Returns the mail servers for a hostname, in the order the lookup returned them. */
export async function resolveMxRecords(
  hostname: string,
  options: DnsMxResolverOptions,
): Promise<MxRecord[]> {
  return lookupWithRetry(MX_ERRORS, () => options.lookup(hostname), options)
}

export async function hasDnsTxtRecord(
  hostname: string,
  expectedRecord: string,
  options: DnsTxtResolverOptions,
): Promise<boolean> {
  return (await resolveTxtRecords(hostname, options)).includes(expectedRecord)
}

async function lookupWithRetry<T>(
  errors: LookupErrors,
  lookup: () => Promise<T>,
  options: DnsRetryOptions,
): Promise<T> {
  const timeoutMs = positiveInteger(options.timeoutMs, 5_000)
  const retries = nonNegativeInteger(options.retries, 2)
  const clock = options.clock ?? systemClock
  let failure: Error = new errors.Failure()
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await withTimeout(lookup(), timeoutMs, clock, errors)
    } catch (error) {
      failure = error instanceof Error ? error : new errors.Failure(String(error), { cause: error })
      // Only a timeout is worth another attempt; other answers, such as NXDOMAIN, are final.
      if (!(failure instanceof errors.Timeout)) throw failure
    }
  }
  throw failure
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  clock: DnsClock,
  errors: LookupErrors,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = clock.setTimeout(() => reject(new errors.Timeout()), timeoutMs)
    void promise.then(
      (value) => {
        clock.clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clock.clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function positiveInteger(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new TypeError('Expected a positive safe integer')
  return value
}

function nonNegativeInteger(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value < 0)
    throw new TypeError('Expected a non-negative safe integer')
  return value
}
