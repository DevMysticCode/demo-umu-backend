import { Module } from '@nestjs/common';
import { PropertyController } from './property.controller';
import { PropertyService } from './property.service';
import { RunningCostsService } from './running-costs.service';
import { FloodRiskService } from './flood-risk.service';
import { BillParserService } from './bill-parser.service';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { PassportModule } from '../passport/passport.module';
import { LandRegistryModule } from '../land-registry/land-registry.module';
import { RewardsModule } from '../rewards/rewards.module';
import { PaymentModule } from '../payment/payment.module';

@Module({
  // PaymentModule imported so the HMLR ownership-check gate can call
  // PaymentService.hasSuccessfulPayment - PassportModule doesn't re-export
  // it, so importing that alone isn't enough (same reason PassportModule
  // itself imports PaymentModule directly for createBuyerAccess).
  imports: [PrismaModule, AuthModule, PassportModule, LandRegistryModule, RewardsModule, PaymentModule],
  controllers: [PropertyController],
  providers: [PropertyService, RunningCostsService, FloodRiskService, BillParserService],
  exports: [PropertyService, RunningCostsService, FloodRiskService, BillParserService],
})
export class PropertyModule {}
