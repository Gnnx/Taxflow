import { Module } from '@nestjs/common';
import { ObligationsService } from './obligations.service';
import { PaymentsService } from './payments.service';
import { PaymentsController } from './payments.controller';

@Module({
  controllers: [PaymentsController],
  providers: [ObligationsService, PaymentsService],
  exports: [ObligationsService, PaymentsService],
})
export class PaymentsModule {}
