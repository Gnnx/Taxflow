import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { AppError } from './errors';

/** Normalises every failure into an RFC 7807 problem detail. */
@Catch()
export class ProblemDetailFilter implements ExceptionFilter {
  private readonly logger = new Logger('Http');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse();
    const req = ctx.getRequest<{ requestId?: string; url?: string; method?: string }>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let title = 'Internal error';
    let detail = 'An unexpected error occurred.';
    let meta: Record<string, unknown> | undefined;

    if (exception instanceof AppError) {
      status = exception.status;
      code = exception.code;
      title = exception.title;
      detail = exception.message;
      meta = exception.meta;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        detail = body;
      } else {
        const b = body as { message?: unknown; error?: string; code?: string };
        detail = Array.isArray(b.message) ? b.message.join('; ') : String(b.message ?? exception.message);
        code = b.code ?? `HTTP_${status}`;
        title = b.error ?? title;
      }
    } else if (exception instanceof Error) {
      const withStatus = exception as Error & { status?: number; code?: string };
      if (withStatus.status === 403) {
        status = 403;
        code = 'FORBIDDEN';
        title = 'Forbidden';
        detail = exception.message;
      } else {
        detail = exception.message;
      }
    }

    if (status >= 500) {
      this.logger.error(
        `${req.method} ${req.url} → ${status} ${code}: ${(exception as Error)?.message}`,
        (exception as Error)?.stack,
      );
    }

    res.status(status).json({
      type: `https://taxflow.ai/errors/${code.toLowerCase()}`,
      title,
      status,
      code,
      detail,
      requestId: req.requestId,
      ...(meta ? { meta } : {}),
    });
  }
}
