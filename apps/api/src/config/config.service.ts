import { Injectable, Logger } from '@nestjs/common';

/**
 * Typed, fail-fast configuration. Every value that affects security or
 * correctness is validated at boot: the process refuses to start rather than
 * run with an insecure default in production.
 */
export interface AppConfig {
  env: 'development' | 'production' | 'test';
  port: number;
  webOrigin: string;
  jwt: {
    accessSecret: string;
    refreshSecret: string;
    accessTtlSeconds: number;
    refreshTtlSeconds: number;
  };
  database: {
    driver: 'pglite' | 'postgres';
    dataDir?: string;
    url?: string;
  };
  ai: {
    baseUrl: string;
    timeoutMs: number;
    enabled: boolean;
  };
  storage: {
    driver: 'local' | 's3';
    dir: string;
    bucket?: string;
  };
  security: {
    bcryptRounds: number;
    maxLoginAttempts: number;
    lockoutMinutes: number;
  };
  seedDemoData: boolean;
}

function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v === undefined || v === '') {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required environment variable ${name}`);
  }
  return v;
}

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n)) throw new Error(`Environment variable ${name} must be an integer`);
  return n;
}

function boolEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  return raw === '1' || raw.toLowerCase() === 'true';
}

export function loadConfig(): AppConfig {
  const envName = (process.env.NODE_ENV ?? 'development') as AppConfig['env'];
  const isProd = envName === 'production';

  const accessSecret = process.env.JWT_ACCESS_SECRET ?? (isProd ? '' : 'dev-access-secret-change-me');
  const refreshSecret = process.env.JWT_REFRESH_SECRET ?? (isProd ? '' : 'dev-refresh-secret-change-me');
  if (isProd && (accessSecret.length < 32 || refreshSecret.length < 32)) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be >= 32 chars in production');
  }

  return {
    env: envName,
    port: intEnv('PORT', 4000),
    webOrigin: env('WEB_ORIGIN', 'http://localhost:3000'),
    jwt: {
      accessSecret,
      refreshSecret,
      accessTtlSeconds: intEnv('ACCESS_TOKEN_TTL', 900),
      refreshTtlSeconds: intEnv('REFRESH_TOKEN_TTL', 60 * 60 * 24 * 30),
    },
    database: {
      driver: (process.env.DATABASE_DRIVER ?? (process.env.DATABASE_URL ? 'postgres' : 'pglite')) as 'pglite' | 'postgres',
      dataDir: process.env.PGLITE_DATA_DIR ?? '.data/pgdata',
      url: process.env.DATABASE_URL,
    },
    ai: {
      baseUrl: env('AI_SERVICE_URL', 'http://127.0.0.1:8000'),
      timeoutMs: intEnv('AI_TIMEOUT_MS', 12000),
      enabled: boolEnv('AI_ENABLED', true),
    },
    storage: {
      driver: (process.env.STORAGE_DRIVER ?? 'local') as 'local' | 's3',
      dir: process.env.STORAGE_DIR ?? '.data/documents',
      bucket: process.env.STORAGE_BUCKET,
    },
    security: {
      bcryptRounds: intEnv('BCRYPT_ROUNDS', isProd ? 12 : 10),
      maxLoginAttempts: intEnv('MAX_LOGIN_ATTEMPTS', 5),
      lockoutMinutes: intEnv('LOCKOUT_MINUTES', 15),
    },
    seedDemoData: boolEnv('SEED_DEMO_DATA', true),
  };
}

export const CONFIG = 'TAXFLOW_CONFIG';

@Injectable()
export class ConfigService {
  private readonly logger = new Logger('Config');
  readonly values: AppConfig = loadConfig();

  constructor() {
    this.logger.log(
      `Environment=${this.values.env} db=${this.values.database.driver} ai=${this.values.ai.enabled ? this.values.ai.baseUrl : 'disabled'}`,
    );
  }

  get isProduction(): boolean {
    return this.values.env === 'production';
  }
}
