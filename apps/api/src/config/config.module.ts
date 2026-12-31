import { Global, Module } from '@nestjs/common';
import { CONFIG, ConfigService } from './config.service';

@Global()
@Module({
  providers: [ConfigService, { provide: CONFIG, useExisting: ConfigService }],
  exports: [ConfigService, CONFIG],
})
export class ConfigModule {}
