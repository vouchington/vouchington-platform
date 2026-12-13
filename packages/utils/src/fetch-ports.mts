/** Ports blocked by https://fetch.spec.whatwg.org/#port-blocking. */
export const FETCH_FORBIDDEN_PORTS: readonly number[] = Object.freeze([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102,
  103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465,
  512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993,
  995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668,
  6669, 6679, 6697, 10080,
])

const FETCH_FORBIDDEN_PORT_SET = new Set(FETCH_FORBIDDEN_PORTS)

export function isFetchForbiddenPort(port: number): boolean {
  return FETCH_FORBIDDEN_PORT_SET.has(port)
}

export function isFetchSafePort(port: number): boolean {
  return Number.isInteger(port) && port >= 0 && port <= 65_535 && !isFetchForbiddenPort(port)
}

/** Minimal server interface so callers can use HTTP or TCP without importing a runtime here. */
export interface LoopbackServer {
  listen(port: number, host: string): unknown
  once(event: 'listening', listener: () => void): unknown
  removeListener(event: 'listening', listener: () => void): unknown
  once(event: 'error', listener: (error: Error) => void): unknown
  removeListener(event: 'error', listener: (error: Error) => void): unknown
  address(): { port: number } | string | null
  close(callback: (error?: Error) => void): unknown
}

export interface LoopbackOptions {
  /** Inclusive ranges reserved by the host. */
  reservedRanges?: readonly { first: number; last: number }[]
  maxBindAttempts?: number
}

export class FetchSafePortExhaustedError extends Error {
  readonly maxBindAttempts: number

  constructor(maxBindAttempts: number) {
    super(`No Fetch-safe loopback port available after ${maxBindAttempts} attempts`)
    this.name = 'FetchSafePortExhaustedError'
    this.maxBindAttempts = maxBindAttempts
  }
}

function bind(server: LoopbackServer): Promise<void> {
  return new Promise((resolve, reject) => {
    function failed(error: unknown) {
      server.removeListener('listening', ready)
      server.removeListener('error', failed)
      reject(error)
    }
    function ready() {
      server.removeListener('error', failed)
      resolve()
    }
    server.once('error', failed)
    server.once('listening', ready)
    try {
      server.listen(0, '127.0.0.1')
    } catch (error) {
      failed(error)
    }
  })
}

/** Leaves the selected port bound to the caller's server until the caller closes it. */
export async function listenOnFetchSafeEphemeralPort(
  server: LoopbackServer,
  options: LoopbackOptions = {},
): Promise<number> {
  const { reservedRanges = [], maxBindAttempts = 100 } = options
  if (!Number.isSafeInteger(maxBindAttempts) || maxBindAttempts < 1) {
    throw new RangeError('maxBindAttempts must be a positive integer')
  }
  for (const { first, last } of reservedRanges) {
    if (
      !Number.isInteger(first) ||
      !Number.isInteger(last) ||
      first < 1 ||
      last > 65535 ||
      first > last
    ) {
      throw new RangeError('Invalid reserved port range')
    }
  }
  for (let attempt = 0; attempt < maxBindAttempts; attempt++) {
    await bind(server)
    const address = server.address()
    if (address && typeof address !== 'string') {
      const { port } = address
      if (
        port > 0 &&
        isFetchSafePort(port) &&
        !reservedRanges.some(({ first, last }) => port >= first && port <= last)
      ) {
        return port
      }
    }
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
    })
  }
  throw new FetchSafePortExhaustedError(maxBindAttempts)
}

/** Returns the HTTP origin of a newly bound loopback server. */
export async function listenOnFetchSafeLoopback(
  server: LoopbackServer,
  options?: LoopbackOptions,
): Promise<string> {
  return `http://127.0.0.1:${await listenOnFetchSafeEphemeralPort(server, options)}`
}
