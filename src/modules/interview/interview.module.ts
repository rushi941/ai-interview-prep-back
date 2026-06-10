import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { InterviewController } from './interview.controller';
import { InterviewService } from './services/interview.service';
import { QuestionGeneratorService } from './services/question-generator.service';
import { AnswerEvaluatorService } from './services/answer-evaluator.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';

@Module({
  imports: [ConfigModule],
  controllers: [InterviewController],
  providers: [
    InterviewService,
    QuestionGeneratorService,
    AnswerEvaluatorService,
    PrismaService,
    AuditService,
  ],
  exports: [InterviewService],
})
export class InterviewModule {}
