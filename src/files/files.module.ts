import { Module } from '@nestjs/common';
import { FilesController } from './files.controller';
import { PublicUploadsController } from './public-uploads.controller';
import { FilesService } from './files.service';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [FilesController, PublicUploadsController],
  providers: [FilesService],
  exports: [FilesService],
})
export class FilesModule {}
