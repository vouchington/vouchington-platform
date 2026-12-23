export {
  DnsLookupError,
  DnsMxLookupError,
  DnsMxTimeoutError,
  DnsTimeoutError,
  DnsTxtLookupError,
  hasDnsTxtRecord,
  resolveMxRecords,
  resolveTxtRecords,
  type DnsClock,
  type DnsMxResolverOptions,
  type DnsRetryOptions,
  type DnsTxtResolverOptions,
  type MxRecord,
} from './dns.mts'
export {
  fetchWellKnownText,
  verifyWellKnownText,
  type FetchWellKnownTextOptions,
  type SecureHttpTransport,
} from './well-known.mts'
