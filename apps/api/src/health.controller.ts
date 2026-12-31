import { Controller, Get } from '@nestjs/common';
import { Public } from './rbac/request-context';
import { DatabaseService } from './db/database.service';
import { AiClient } from './ai/ai.client';
import { ConfigService } from './config/config.service';
import { Inject } from '@nestjs/common';
import { CONFIG } from './config/config.service';
import { JobsService } from './jobs/jobs.service';
import { APP_VERSION } from './version';

@Controller()
export class HealthController {
  constructor(
    private readonly db: DatabaseService,
    private readonly ai: AiClient,
    private readonly jobs: JobsService,
    @Inject(CONFIG) private readonly config: ConfigService,
  ) {}

  @Public()
  @Get('health')
  async health() {
    let database = 'ok';
    try {
      await this.db.query('select 1');
    } catch {
      database = 'error';
    }
    return {
      status: database === 'ok' ? 'healthy' : 'degraded',
      service: 'taxflow-api',
      version: APP_VERSION,
      environment: this.config.values.env,
      database: { status: database, driver: this.config.values.database.driver },
      ai: await this.ai.health(),
      jobs: await this.jobs.stats(),
      time: new Date().toISOString(),
    };
  }
}
