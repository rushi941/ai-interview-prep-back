import { Test, TestingModule } from '@nestjs/testing';
import { AnalysisService } from './analysis.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';
import { ConfigService } from '@nestjs/config';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AuditAction, AnalysisStatus } from '@prisma/client';

// Mock ioredis
const mockRedisInstance = {
  set: jest.fn(),
  del: jest.fn(),
  quit: jest.fn(),
};

jest.mock('ioredis', () => {
  const mockConstructor = jest.fn().mockImplementation(() => mockRedisInstance);
  return {
    __esModule: true,
    default: mockConstructor,
    Redis: mockConstructor,
  };
});

describe('AnalysisService Unit Tests', () => {
  let service: AnalysisService;

  const mockPrismaService = {
    resume: {
      findFirst: jest.fn(),
    },
    resumeAnalysis: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
  };

  const mockAuditService = {
    log: jest.fn(),
  };

  const mockQueue = {
    add: jest.fn(),
    getJobCounts: jest.fn(),
  };

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'REDIS_HOST') return 'localhost';
      if (key === 'REDIS_PORT') return '6379';
      return null;
    }),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnalysisService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: AuditService, useValue: mockAuditService },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: 'ANALYSIS_QUEUE', useValue: mockQueue },
      ],
    }).compile();

    service = module.get<AnalysisService>(AnalysisService);
    jest.clearAllMocks();
  });

  describe('acquireLock', () => {
    it('should return true if lock is successfully acquired in Redis', async () => {
      mockRedisInstance.set.mockResolvedValue('OK');
      const res = await service.acquireLock('r1');
      expect(mockRedisInstance.set).toHaveBeenCalledWith(
        'resume:r1:analysis',
        'locked',
        'EX',
        300,
        'NX'
      );
      expect(res).toBe(true);
    });

    it('should return false if lock is already held in Redis', async () => {
      mockRedisInstance.set.mockResolvedValue(null);
      const res = await service.acquireLock('r1');
      expect(res).toBe(false);
    });
  });

  describe('triggerAnalysis', () => {
    it('should throw NotFoundException if resume does not exist or belong to user', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(null);

      await expect(service.triggerAnalysis('user-1', 'r-missing'))
        .rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if an analysis is already processing/queued', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({ id: 'r1', userId: 'user-1' });
      mockPrismaService.resumeAnalysis.findFirst.mockResolvedValue({
        id: 'a1',
        status: AnalysisStatus.PROCESSING,
      });

      await expect(service.triggerAnalysis('user-1', 'r1'))
        .rejects.toThrow(new BadRequestException('An analysis job is already active for this resume.'));
    });

    it('should throw BadRequestException if already completed and force is false', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({ id: 'r1', userId: 'user-1' });
      mockPrismaService.resumeAnalysis.findFirst.mockResolvedValue({
        id: 'a1',
        status: AnalysisStatus.COMPLETED,
      });

      await expect(service.triggerAnalysis('user-1', 'r1', false))
        .rejects.toThrow(new BadRequestException('Resume is already analyzed. Use reanalyze to trigger a new run.'));
    });

    it('should throw BadRequestException if Redis idempotency lock fails', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({ id: 'r1', userId: 'user-1' });
      mockPrismaService.resumeAnalysis.findFirst.mockResolvedValue(null); // No prior analysis
      mockRedisInstance.set.mockResolvedValue(null); // Lock failed

      await expect(service.triggerAnalysis('user-1', 'r1'))
        .rejects.toThrow(new BadRequestException('A processing job is already active for this resume.'));
    });

    it('should pre-create analysis, enqueue job, set status to QUEUED, and log audit log', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({ id: 'r1', userId: 'user-1' });
      mockPrismaService.resumeAnalysis.findFirst.mockResolvedValue(null);
      mockRedisInstance.set.mockResolvedValue('OK'); // Lock acquired
      mockPrismaService.resumeAnalysis.create.mockResolvedValue({ id: 'a-new', status: AnalysisStatus.PENDING });
      mockPrismaService.resumeAnalysis.update.mockResolvedValue({ id: 'a-new', status: AnalysisStatus.QUEUED });

      const res = await service.triggerAnalysis('user-1', 'r1', false);

      // Verify db create
      expect(mockPrismaService.resumeAnalysis.create).toHaveBeenCalledWith({
        data: {
          resumeId: 'r1',
          status: AnalysisStatus.PENDING,
        },
      });

      // Verify queue addition
      expect(mockQueue.add).toHaveBeenCalledWith(
        'analyze',
        { resumeId: 'r1', userId: 'user-1', analysisId: 'a-new' },
        expect.any(Object)
      );

      // Verify status update
      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenCalledWith({
        where: { id: 'a-new' },
        data: { status: AnalysisStatus.QUEUED },
      });

      // Verify audit log
      expect(mockAuditService.log).toHaveBeenCalledWith(
        AuditAction.RESUME_ANALYSIS_REQUESTED,
        'user-1',
        { resumeId: 'r1', analysisId: 'a-new' }
      );

      expect(res.status).toEqual(AnalysisStatus.QUEUED);
    });

    it('should bypass already completed checks and trigger re-analysis if force is true', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({ id: 'r1', userId: 'user-1' });
      mockPrismaService.resumeAnalysis.findFirst.mockResolvedValue({
        id: 'a-old',
        status: AnalysisStatus.COMPLETED, // Completed before, but forcing!
      });
      mockRedisInstance.set.mockResolvedValue('OK');
      mockPrismaService.resumeAnalysis.create.mockResolvedValue({ id: 'a-new', status: AnalysisStatus.PENDING });
      mockPrismaService.resumeAnalysis.update.mockResolvedValue({ id: 'a-new', status: AnalysisStatus.QUEUED });

      const res = await service.triggerAnalysis('user-1', 'r1', true);

      expect(res.status).toEqual(AnalysisStatus.QUEUED);
    });
  });

  describe('getLatestAnalysis', () => {
    it('should throw NotFoundException if no completed analysis exists', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({ id: 'r1', userId: 'user-1' });
      mockPrismaService.resumeAnalysis.findFirst.mockResolvedValue(null);

      await expect(service.getLatestAnalysis('user-1', 'r1'))
        .rejects.toThrow(NotFoundException);
    });

    it('should return the latest completed analysis record', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({ id: 'r1', userId: 'user-1' });
      const completedAnalysis = { id: 'a1', status: AnalysisStatus.COMPLETED, atsScore: 85 };
      mockPrismaService.resumeAnalysis.findFirst.mockResolvedValue(completedAnalysis);

      const res = await service.getLatestAnalysis('user-1', 'r1');
      expect(res).toEqual(completedAnalysis);
    });
  });

  describe('onModuleDestroy', () => {
    it('should call quit on redis client', async () => {
      mockRedisInstance.quit.mockResolvedValue('OK');
      await service.onModuleDestroy();
      expect(mockRedisInstance.quit).toHaveBeenCalled();
    });
  });

  describe('releaseLock', () => {
    it('should delete lock key from Redis', async () => {
      mockRedisInstance.del.mockResolvedValue(1);
      await service.releaseLock('r1');
      expect(mockRedisInstance.del).toHaveBeenCalledWith('resume:r1:analysis');
    });
  });

  describe('getLatestAnalysis extra checks', () => {
    it('should throw NotFoundException if resume does not exist', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(null);
      await expect(service.getLatestAnalysis('user-1', 'r-missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('getAnalysisHistory', () => {
    it('should throw NotFoundException if resume does not exist', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(null);
      await expect(service.getAnalysisHistory('user-1', 'r-missing')).rejects.toThrow(NotFoundException);
    });

    it('should return list of all analysis runs for the resume', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({ id: 'r1', userId: 'user-1' });
      const mockList = [{ id: 'a1', status: AnalysisStatus.COMPLETED }];
      mockPrismaService.resumeAnalysis.findMany.mockResolvedValue(mockList);

      const res = await service.getAnalysisHistory('user-1', 'r1');
      expect(res).toEqual(mockList);
      expect(mockPrismaService.resumeAnalysis.findMany).toHaveBeenCalledWith({
        where: { resumeId: 'r1' },
        orderBy: { createdAt: 'desc' },
      });
    });
  });

  describe('getAnalysisStatus', () => {
    it('should throw NotFoundException if resume does not exist', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(null);
      await expect(service.getAnalysisStatus('user-1', 'r-missing')).rejects.toThrow(NotFoundException);
    });

    it('should return default PENDING status if no analysis record exists', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({ id: 'r1', userId: 'user-1' });
      mockPrismaService.resumeAnalysis.findFirst.mockResolvedValue(null);

      const res = await service.getAnalysisStatus('user-1', 'r1');
      expect(res).toEqual({
        resumeId: 'r1',
        status: AnalysisStatus.PENDING,
        errorMessage: null,
      });
    });

    it('should return status of the latest analysis run', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({ id: 'r1', userId: 'user-1' });
      mockPrismaService.resumeAnalysis.findFirst.mockResolvedValue({
        status: AnalysisStatus.FAILED,
        errorMessage: 'Something went wrong',
      });

      const res = await service.getAnalysisStatus('user-1', 'r1');
      expect(res).toEqual({
        resumeId: 'r1',
        status: AnalysisStatus.FAILED,
        errorMessage: 'Something went wrong',
      });
    });
  });

  describe('getQueueMetrics', () => {
    it('should compile and map queue stats from BullMQ counts', async () => {
      mockQueue.getJobCounts.mockResolvedValue({
        waiting: 5,
        active: 2,
        completed: 10,
        failed: 1,
        delayed: 0,
      });

      const res = await service.getQueueMetrics();
      expect(res).toEqual({
        queued: 5,
        processing: 2,
        completed: 10,
        failed: 1,
        retrying: 0,
      });
    });
  });
});
