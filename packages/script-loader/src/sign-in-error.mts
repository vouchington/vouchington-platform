export type SignInErrorCode = 'login_in_progress' | 'not_loaded' | 'provider_error'

/** A sign-in that failed. One the person cancelled rejects with `OAuthCancelledError` instead. */
export class SignInError extends Error {
  readonly code: SignInErrorCode

  constructor(code: SignInErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'SignInError'
    this.code = code
  }
}
