import { Module } from '@nestjs/common';
import { ServiceOrdersController } from './service-orders.controller';
import { ServiceOrdersService } from './service-orders.service';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [ServiceOrdersController],
  providers: [ServiceOrdersService],
  // Exported so PaymentModule can forward 'service_order' webhook events.
  exports: [ServiceOrdersService],
})
export class ServiceOrdersModule {}
