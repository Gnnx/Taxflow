import { Module } from '@nestjs/common';
import { AssistantController } from './assistant.controller';
import { AssistantService } from './assistant.service';
import { TaxModule } from '../tax/tax.module';
import { RiskModule } from '../risk/risk.module';
import { PaymentsModule } from '../payments/payments.module';

@Module({
  imports: [TaxModule, RiskModule, PaymentsModule],
  controllers: [AssistantController],
  providers: [AssistantService],
  exports: [AssistantService],
})
export class AssistantModule {}
