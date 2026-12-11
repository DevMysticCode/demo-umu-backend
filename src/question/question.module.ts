import { Module } from '@nestjs/common';
import { QuestionService } from './question.service';
import { QuestionController } from './question.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '../passport/passport.module';
import { RewardsModule } from '../rewards/rewards.module';
import { DocumentsModule } from '../documents/documents.module';
import { FilesModule } from '../files/files.module';

@Module({
  // DocumentsModule — reused for the Landlord Passport's multi-copy
  // certificate retention (client feedback items 1a/3). See
  // question.controller.ts's /copies endpoints. FilesModule — signs the
  // upload URL handed back to the client right after a file is uploaded
  // (uploadQuestionFile/uploadPartFile), same as task.service.ts and
  // passport.service.ts already do when an answer is re-fetched later.
  imports: [PrismaModule, JwtModule.register({ secret: process.env.JWT_SECRET }), PassportModule, RewardsModule, DocumentsModule, FilesModule],
  providers: [QuestionService],
  controllers: [QuestionController],
})
export class QuestionModule {}
