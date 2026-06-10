import { Module } from '@nestjs/common';
import { Queue } from 'bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AnalysisService } from './analysis.service';
import { AnalysisController, AdminAnalysisController } from './analysis.controller';
import { AnalysisWorker } from './analysis.worker';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';

@Module({
  imports: [ConfigModule],
  controllers: [AnalysisController, AdminAnalysisController],
  providers: [
    AnalysisService,
    AnalysisWorker,
    PrismaService,
    AuditService,
    {
      provide: 'ANALYSIS_QUEUE',
      useFactory: (configService: ConfigService) => {
        const redisHost = configService.get<string>('REDIS_HOST') || 'localhost';
        const redisPort = parseInt(configService.get<string>('REDIS_PORT') || '6379', 10);
        return new Queue('resume-analysis-queue', {
          connection: {
            host: redisHost,
            port: redisPort,
          },
        });
      },
      inject: [ConfigService],
    },
  ],
  exports: [AnalysisService],
})
export class AnalysisModule {}
