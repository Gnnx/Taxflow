import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { TaxModule } from '../tax/tax.module';
import { RiskModule } from '../risk/risk.module';
import { PaymentsModule } from '../payments/payments.module';

@Module({
  imports: [TaxModule, RiskModule, PaymentsModule],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
