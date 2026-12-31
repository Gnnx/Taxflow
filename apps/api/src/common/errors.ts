/** Domain error carrying an RFC 7807 problem detail. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly title = 'Request failed',
    readonly meta?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
  }

  static badRequest(code: string, message: string, meta?: Record<string, unknown>) {
    return new AppError(400, code, message, 'Invalid request', meta);
  }
  static unauthorised(code: string, message = 'Authentication required') {
    return new AppError(401, code, message, 'Not authenticated');
  }
  static forbidden(code: string, message = 'You do not have permission to perform this action') {
    return new AppError(403, code, message, 'Forbidden');
  }
  static notFound(code: string, message = 'Resource not found') {
    return new AppError(404, code, message, 'Not found');
  }
  static conflict(code: string, message: string, meta?: Record<string, unknown>) {
    return new AppError(409, code, message, 'Conflict', meta);
  }
  static unprocessable(code: string, message: string, meta?: Record<string, unknown>) {
    return new AppError(422, code, message, 'Validation failed', meta);
  }
  static tooMany(code: string, message: string) {
    return new AppError(429, code, message, 'Too many requests');
  }
  static internal(code: string, message = 'Unexpected error') {
    return new AppError(500, code, message, 'Internal error');
  }
}
