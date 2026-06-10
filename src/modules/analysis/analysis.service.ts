import { Injectable, Inject, BadRequestException, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';
import { AuditAction, AnalysisStatus, ResumeAnalysis } from '@prisma/client';

@Injectable()
export class AnalysisService implements OnModuleDestroy {
  private redisClient: Redis;

  constructor(
    @Inject('ANALYSIS_QUEUE') private analysisQueue: Queue,
    private configService: ConfigService,
    private prisma: PrismaService,
    private auditService: AuditService,
  ) {
    const redisHost = this.configService.get<string>('REDIS_HOST') || 'localhost';
    const redisPort = parseInt(this.configService.get<string>('REDIS_PORT') || '6379', 10);
    this.redisClient = new Redis({
      host: redisHost,
      port: redisPort,
    });
  }

  async onModuleDestroy() {
    await this.redisClient.quit();
  }

  async acquireLock(resumeId: string): Promise<boolean> {
    const lockKey = `resume:${resumeId}:analysis`;
    const result = await this.redisClient.set(lockKey, 'locked', 'EX', 300, 'NX');
    return result === 'OK';
  }

  async releaseLock(resumeId: string): Promise<void> {
    const lockKey = `resume:${resumeId}:analysis`;
    await this.redisClient.del(lockKey);
  }

  async triggerAnalysis(userId: string, resumeId: string, force = false): Promise<ResumeAnalysis> {
    // 1. Verify resume ownership
    const resume = await this.prisma.resume.findFirst({
      where: { id: resumeId, userId, deletedAt: null },
    });
    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    // 2. Check if already analyzed / processing
    const latest = await this.prisma.resumeAnalysis.findFirst({
      where: { resumeId },
      orderBy: { createdAt: 'desc' },
    });

    if (latest) {
      if (latest.status === AnalysisStatus.PROCESSING || latest.status === AnalysisStatus.QUEUED) {
        throw new BadRequestException('An analysis job is already active for this resume.');
      }
      if (latest.status === AnalysisStatus.COMPLETED && !force) {
        throw new BadRequestException('Resume is already analyzed. Use reanalyze to trigger a new run.');
      }
    }

    // 3. Check/Acquire Redis Idempotency Lock
    const locked = await this.acquireLock(resumeId);
    if (!locked) {
      throw new BadRequestException('A processing job is already active for this resume.');
    }

    // 4. Create analysis record in DB
    const analysis = await this.prisma.resumeAnalysis.create({
      data: {
        resumeId,
        status: AnalysisStatus.PENDING,
      },
    });

    // 5. Enqueue job into BullMQ
    await this.analysisQueue.add('analyze', {
      resumeId,
      userId,
      analysisId: analysis.id,
    }, {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 5000,
      },
      removeOnComplete: true,
      removeOnFail: false,
    });

    // 6. Update status to QUEUED
    const updated = await this.prisma.resumeAnalysis.update({
      where: { id: analysis.id },
      data: { status: AnalysisStatus.QUEUED },
    });

    // 7. Audit log the request
    await this.auditService.log(AuditAction.RESUME_ANALYSIS_REQUESTED, userId, { resumeId, analysisId: analysis.id });

    return updated;
  }

  async getLatestAnalysis(userId: string, resumeId: string): Promise<ResumeAnalysis> {
    // Verify ownership first
    const resume = await this.prisma.resume.findFirst({
      where: { id: resumeId, userId, deletedAt: null },
    });
    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    const latest = await this.prisma.resumeAnalysis.findFirst({
      where: { resumeId, status: AnalysisStatus.COMPLETED },
      orderBy: { createdAt: 'desc' },
    });
    if (!latest) {
      throw new NotFoundException('No completed analysis found for this resume.');
    }

    return latest;
  }

  async getAnalysisHistory(userId: string, resumeId: string): Promise<ResumeAnalysis[]> {
    // Verify ownership
    const resume = await this.prisma.resume.findFirst({
      where: { id: resumeId, userId, deletedAt: null },
    });
    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    return this.prisma.resumeAnalysis.findMany({
      where: { resumeId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getAnalysisStatus(userId: string, resumeId: string): Promise<{ resumeId: string; status: AnalysisStatus; errorMessage: string | null }> {
    // Verify ownership
    const resume = await this.prisma.resume.findFirst({
      where: { id: resumeId, userId, deletedAt: null },
    });
    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    const latest = await this.prisma.resumeAnalysis.findFirst({
      where: { resumeId },
      orderBy: { createdAt: 'desc' },
    });

    if (!latest) {
      // If no analysis record exists, we fallback to showing the resume's status if active
      return {
        resumeId,
        status: AnalysisStatus.PENDING,
        errorMessage: null,
      };
    }

    return {
      resumeId,
      status: latest.status,
      errorMessage: latest.errorMessage,
    };
  }

  async getQueueMetrics(): Promise<{ queued: number; processing: number; completed: number; failed: number; retrying: number }> {
    const counts = await this.analysisQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
    return {
      queued: counts.waiting,
      processing: counts.active,
      completed: counts.completed,
      failed: counts.failed,
      retrying: counts.delayed,
    };
  }
}
