import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from './config/config.module';
import { DatabaseModule } from './db/database.module';
import { AuditModule } from './audit/audit.module';
import { CoreModule } from './core/core.module';
import { AuthModule } from './auth/auth.module';
import { AuthGuard } from './auth/auth.guard';
import { IdentityModule } from './identity/identity.module';
import { PlatformModule } from './platform/platform.module';
import { RulesModule } from './rules/rules.module';
import { TaxModule } from './tax/tax.module';
import { DocumentsModule } from './invoices/documents.module';
import { PayrollModule } from './payroll/payroll.module';
import { PropertyModule } from './property/property.module';
import { DeclarationsModule } from './declarations/declarations.module';
import { PaymentsModule } from './payments/payments.module';
import { RiskModule } from './risk/risk.module';
import { AssistantModule } from './assistant/assistant.module';
import { ReportsModule } from './reports/reports.module';
import { InstitutionModule } from './institution/institution.module';
import { NotificationsModule } from './notifications/notifications.module';
import { ComplianceModule } from './compliance/compliance.module';
import { JobsModule } from './jobs/jobs.module';
import { AiModule } from './ai/ai.module';
import { StorageModule } from './storage/storage.module';
import { SeedModule } from './seed/seed.module';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    StorageModule,
    AiModule,
    JobsModule,
    AuditModule,
    CoreModule,
    AuthModule,
    IdentityModule,
    PlatformModule,
    RulesModule,
    TaxModule,
    DocumentsModule,
    PayrollModule,
    PropertyModule,
    DeclarationsModule,
    PaymentsModule,
    RiskModule,
    ComplianceModule,
    AssistantModule,
    ReportsModule,
    InstitutionModule,
    NotificationsModule,
    SeedModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
