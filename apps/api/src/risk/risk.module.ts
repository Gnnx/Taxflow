import { Module } from '@nestjs/common';
import { RiskController } from './risk.controller';
import { RiskService } from './risk.service';
import { PayrollModule } from '../payroll/payroll.module';
import { PropertyModule } from '../property/property.module';

@Module({
  imports: [PayrollModule, PropertyModule],
  controllers: [RiskController],
  providers: [RiskService],
  exports: [RiskService],
})
export class RiskModule {}
