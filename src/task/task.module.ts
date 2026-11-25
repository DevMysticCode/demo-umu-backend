import { Module } from '@nestjs/common';
import { TaskService } from './task.service';
import { TaskController } from './task.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '../passport/passport.module';
import { RewardsModule } from '../rewards/rewards.module';
import { FilesModule } from '../files/files.module';

@Module({
  imports: [
    PrismaModule,
    JwtModule.register({ secret: process.env.JWT_SECRET }),
    PassportModule,
    RewardsModule,
    FilesModule,
  ],
  providers: [TaskService],
  controllers: [TaskController],
})
export class TaskModule {}
