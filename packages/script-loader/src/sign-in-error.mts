export type SignInErrorCode =
  | 'login_in_progress'
  | 'not_completed'
  | 'not_loaded'
  | 'permission_denied'
  | 'provider_error'

/**
 * A sign-in that failed. One the person cancelled with Google or Apple rejects with
 * `OAuthCancelledError` instead; Facebook does not say whether they did.
 */
export class SignInError extends Error {
  readonly code: SignInErrorCode

  constructor(code: SignInErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'SignInError'
    this.code = code
  }
}
