import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { AppModule } from './app.module';
import { ConfigService } from './config/config.service';
import { ProblemDetailFilter } from './common/filters';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  const config = app.get(ConfigService);

  // Versioning is expressed in the controller paths (/v1/...), so no global
  // version prefix is applied here — one canonical URL per endpoint.
  app.useGlobalFilters(new ProblemDetailFilter());

  // Correlation id on every request, propagated to the AI service and logs.
  app.use((req: { headers: Record<string, unknown>; requestId?: string }, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
    const incoming = req.headers['x-request-id'];
    const requestId = typeof incoming === 'string' && incoming.length <= 128 ? incoming : randomUUID();
    req.requestId = requestId;
    req.headers['x-request-id'] = requestId;
    res.setHeader('x-request-id', requestId);
    next();
  });

  // Security headers for the API surface.
  app.use((_req: unknown, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.enableCors({
    origin: [config.values.webOrigin],
    credentials: true,
    allowedHeaders: ['content-type', 'authorization', 'x-tenant-id', 'x-request-id', 'idempotency-key'],
    exposedHeaders: ['x-request-id'],
  });

  await app.listen(config.values.port, '0.0.0.0');
  logger.log(`TAXFLOW AI API listening on 0.0.0.0:${config.values.port} (${config.values.env})`);
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Fatal startup error', err);
  process.exit(1);
});
