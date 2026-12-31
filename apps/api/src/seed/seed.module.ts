import { Module } from '@nestjs/common';
import { SeedService } from './seed.service';
import { TaxModule } from '../tax/tax.module';
import { PayrollModule } from '../payroll/payroll.module';
import { PropertyModule } from '../property/property.module';
import { DeclarationsModule } from '../declarations/declarations.module';
import { PaymentsModule } from '../payments/payments.module';
import { RiskModule } from '../risk/risk.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [TaxModule, PayrollModule, PropertyModule, DeclarationsModule, PaymentsModule, RiskModule, NotificationsModule],
  providers: [SeedService],
})
export class SeedModule {}
