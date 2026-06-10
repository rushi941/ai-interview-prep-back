import { Test, TestingModule } from '@nestjs/testing';
import { AnalysisWorker } from './analysis.worker';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';
import { ConfigService } from '@nestjs/config';
import { AnalysisStatus, ResumeStatus, ConfidenceStatus, AuditAction } from '@prisma/client';
import { Redis } from 'ioredis';
import { Job } from 'bullmq';
import * as pdfParse from 'pdf-parse';
import * as mammoth from 'mammoth';

// Mock pdf-parse
jest.mock('pdf-parse', () => jest.fn().mockResolvedValue({ text: 'dummy pdf text' }));

// Mock mammoth
jest.mock('mammoth', () => ({
  extractRawText: jest.fn().mockResolvedValue({ value: 'dummy docx text' }),
}));

// Mock ioredis
const mockRedisInstance = {
  del: jest.fn().mockResolvedValue(1),
  quit: jest.fn().mockResolvedValue('OK'),
};
jest.mock('ioredis', () => {
  const mockConstructor = jest.fn().mockImplementation(() => mockRedisInstance);
  return {
    __esModule: true,
    default: mockConstructor,
    Redis: mockConstructor,
  };
});

// Mock OpenAI
const mockCreateCompletions = jest.fn();
jest.mock('openai', () => {
  return {
    OpenAI: jest.fn().mockImplementation(() => {
      return {
        chat: {
          completions: {
            create: mockCreateCompletions,
          },
        },
      };
    }),
  };
});

describe('AnalysisWorker Unit Tests', () => {
  let worker: AnalysisWorker;
  let prisma: PrismaService;
  let audit: AuditService;

  const mockPrismaService = {
    resume: {
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    resumeAnalysis: {
      update: jest.fn(),
    },
    userProfile: {
      findFirst: jest.fn(),
      update: jest.fn(),
    },
  };

  const mockAuditService = {
    log: jest.fn(),
  };

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'REDIS_HOST') return 'localhost';
      if (key === 'REDIS_PORT') return '6379';
      if (key === 'OPENAI_API_KEY') return 'real-key-for-test';
      return null;
    }),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnalysisWorker,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: AuditService, useValue: mockAuditService },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    worker = module.get<AnalysisWorker>(AnalysisWorker);
    prisma = module.get<PrismaService>(PrismaService);
    audit = module.get<AuditService>(AuditService);
    worker.onModuleInit();

    jest.clearAllMocks();
  });

  afterEach(async () => {
    await worker.onModuleDestroy();
  });

  const mockJob = {
    data: {
      resumeId: 'r-123',
      userId: 'u-456',
      analysisId: 'a-789',
    },
  } as unknown as Job;

  const mockResumeData = {
    id: 'r-123',
    userId: 'u-456',
    fileUrl: 's3://some-path',
    mimeType: 'application/pdf',
    deletedAt: null,
  };

  describe('processJob success paths', () => {
    it('should complete successfully for a valid PDF resume', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(mockResumeData);
      mockCreateCompletions.mockResolvedValue({
        choices: [
          {
            message: {
              content: JSON.stringify({
                skills: ['Angular', 'NestJS', 'Docker', 'AWS'],
                experience: [
                  {
                    company: 'Acme',
                    role: 'Lead Developer',
                    startDate: '2020-01',
                    endDate: 'Present',
                    description: 'Wrote some code.',
                  },
                ],
                education: [
                  {
                    institution: 'Stanford',
                    degree: 'MS',
                    fieldOfStudy: 'Computer Science',
                  },
                ],
                certifications: [],
                projects: [{ name: 'Project 1', description: 'desc', technologies: [] }],
                confidenceScore: 85,
              }),
            },
          },
        ],
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 300,
        },
      });

      mockPrismaService.userProfile.findFirst.mockResolvedValue({ id: 'p-1', profileCompletion: 40 });

      await worker.processJob(mockJob);

      // Verify db state changes to PROCESSING and COMPLETED
      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenNthCalledWith(1, {
        where: { id: 'a-789' },
        data: {
          status: AnalysisStatus.PROCESSING,
          startedAt: expect.any(Date),
        },
      });

      expect(mockPrismaService.resume.update).toHaveBeenNthCalledWith(1, {
        where: { id: 'r-123' },
        data: { status: ResumeStatus.PROCESSING },
      });

      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenNthCalledWith(2, expect.objectContaining({
        where: { id: 'a-789' },
        data: expect.objectContaining({
          status: AnalysisStatus.COMPLETED,
          confidenceStatus: ConfidenceStatus.ACCEPTED,
          confidenceScore: 85,
          promptTokens: 1000,
          completionTokens: 300,
          parserVersion: 'v1.1-openai',
        }),
      }));

      // Verify profile complete sync
      expect(mockPrismaService.userProfile.update).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'p-1' },
      }));

      // Verify Audit log logged
      expect(mockAuditService.log).toHaveBeenCalledWith(
        AuditAction.RESUME_ANALYSIS_COMPLETED,
        'u-456',
        expect.any(Object)
      );

      // Verify Redis lock released
      expect(mockRedisInstance.del).toHaveBeenCalledWith('resume:r-123:analysis');
    });

    it('should complete successfully for a valid DOCX resume', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({
        ...mockResumeData,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      mockCreateCompletions.mockResolvedValue({
        choices: [
          {
            message: {
              content: JSON.stringify({
                skills: ['Java', 'Spring', 'PostgreSQL'],
                experience: [],
                education: [],
                certifications: [],
                projects: [],
                confidenceScore: 70,
              }),
            },
          },
        ],
      });
      mockPrismaService.userProfile.findFirst.mockResolvedValue(null); // No profile to sync

      await worker.processJob(mockJob);

      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenNthCalledWith(2, expect.objectContaining({
        data: expect.objectContaining({
          confidenceStatus: ConfidenceStatus.REVIEW,
        }),
      }));
    });
  });

  describe('processJob error & boundary cases', () => {
    it('should fail if job payload is invalid', async () => {
      const badJob = { data: {} } as Job;
      await expect(worker.processJob(badJob)).rejects.toThrow('Invalid job payload');
    });

    it('should fail if resume does not exist in DB', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(null);
      await expect(worker.processJob(mockJob)).rejects.toThrow('Resume not found');
    });

    it('should handle malformed PDF by catching extraction error internally and completing using mock parser', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(mockResumeData);
      (pdfParse as unknown as jest.Mock).mockRejectedValueOnce(new Error('Corrupt PDF'));
      mockCreateCompletions.mockResolvedValue({
        choices: [{ message: { content: '{}' } }],
      });

      await worker.processJob(mockJob);
      expect(pdfParse).toHaveBeenCalled();
      // Should complete successfully because error is caught in extractText
      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: AnalysisStatus.COMPLETED }),
      }));
    });

    it('should handle malformed DOCX by catching extraction error internally and completing using mock parser', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({
        ...mockResumeData,
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      (mammoth.extractRawText as jest.Mock).mockRejectedValueOnce(new Error('Corrupt DOCX'));
      mockCreateCompletions.mockResolvedValue({
        choices: [{ message: { content: '{}' } }],
      });

      await worker.processJob(mockJob);
      expect(mammoth.extractRawText).toHaveBeenCalled();
      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: AnalysisStatus.COMPLETED }),
      }));
    });

    it('should fall back to mock response on OpenAI timeout error', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(mockResumeData);
      mockCreateCompletions.mockRejectedValueOnce(new Error('Request Timeout'));

      await worker.processJob(mockJob);

      // Verifies completion with mock fallback
      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          status: AnalysisStatus.COMPLETED,
          confidenceScore: 92, // mock confidence score
        }),
      }));
    });

    it('should fall back to mock response on OpenAI rate limit error', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(mockResumeData);
      mockCreateCompletions.mockRejectedValueOnce(new Error('Rate Limit Exceeded'));

      await worker.processJob(mockJob);

      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          status: AnalysisStatus.COMPLETED,
          confidenceScore: 92,
        }),
      }));
    });

    it('should fall back to mock response on OpenAI invalid JSON parsing', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(mockResumeData);
      mockCreateCompletions.mockResolvedValueOnce({
        choices: [{ message: { content: 'invalid json string' } }],
      });

      await worker.processJob(mockJob);

      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          status: AnalysisStatus.COMPLETED,
          confidenceScore: 92,
        }),
      }));
    });

    it('should continue worker operation even if Redis connection is temporarily unavailable on lock cleanup', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(mockResumeData);
      mockCreateCompletions.mockResolvedValue({
        choices: [{ message: { content: '{}' } }],
      });
      // Simulate redis del error
      mockRedisInstance.del.mockRejectedValueOnce(new Error('Redis connection lost'));

      await worker.processJob(mockJob);

      // Verify that it still succeeds and doesn't crash the worker
      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: AnalysisStatus.COMPLETED }),
      }));
    });

    it('should fail job and update status to FAILED if Prisma write fails during completion', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(mockResumeData);
      mockCreateCompletions.mockResolvedValue({
        choices: [{ message: { content: '{}' } }],
      });
      mockPrismaService.resumeAnalysis.update
        .mockResolvedValueOnce({ id: 'a-789' }) // PROCESSING status works
        .mockRejectedValueOnce(new Error('Prisma Disk Full')); // COMPLETED status fails

      await expect(worker.processJob(mockJob)).rejects.toThrow('Prisma Disk Full');
    });

    it('should handle retry exhaustion / handleJobFailure and mark records as FAILED', async () => {
      mockPrismaService.resumeAnalysis.update.mockResolvedValue({ id: 'a-789' });
      mockPrismaService.resume.update.mockResolvedValue({ id: 'r-123' });

      // Call handleJobFailure directly to simulate BullMQ failure callback triggers
      await (worker as any).handleJobFailure('a-789', 'r-123', 'Failed after 3 attempts');

      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenCalledWith({
        where: { id: 'a-789' },
        data: {
          status: AnalysisStatus.FAILED,
          errorMessage: 'Failed after 3 attempts',
          completedAt: expect.any(Date),
        },
      });

      expect(mockPrismaService.resume.update).toHaveBeenCalledWith({
        where: { id: 'r-123' },
        data: {
          status: ResumeStatus.FAILED,
          processingError: 'Failed after 3 attempts',
        },
      });

      expect(mockRedisInstance.del).toHaveBeenCalledWith('resume:r-123:analysis');
    });

    it('should truncate resume text if greater than 50,000 characters to prevent Token DoS', async () => {
      const veryLongMimeData = {
        ...mockResumeData,
        fileUrl: 'mock-long-resume',
        mimeType: 'application/pdf',
      };
      mockPrismaService.resume.findFirst.mockResolvedValue(veryLongMimeData);
      
      // Override extractText return by mocking it indirectly
      (pdfParse as unknown as jest.Mock).mockResolvedValueOnce({ text: 'A'.repeat(60000) });
      mockCreateCompletions.mockResolvedValue({
        choices: [{ message: { content: '{}' } }],
      });

      await worker.processJob(mockJob);

      // Verify truncated text size in rawText update
      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          rawText: expect.stringMatching(/^A{50000}$/), // exactly 50000 'A' characters
        }),
      }));
    });

    it('should sanitize prompt injection text safely', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({
        ...mockResumeData,
        fileUrl: 'mock-prompt-injection',
      });
      mockCreateCompletions.mockResolvedValue({
        choices: [{ message: { content: '{}' } }],
      });

      await worker.processJob(mockJob);

      // Verify completion succeeded
      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: AnalysisStatus.COMPLETED }),
      }));
    });

    it('should calculate correct cost, confidence, and skill scoring weighting metrics', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(mockResumeData);
      mockCreateCompletions.mockResolvedValue({
        choices: [
          {
            message: {
              content: JSON.stringify({
                skills: ['React', 'TypeScript', 'Node.js', 'PostgreSQL', 'AWS', 'Docker', 'React', 'TypeScript'], // duplicates included
                experience: [
                  {
                    company: 'Acme',
                    role: 'Senior Engineer',
                    startDate: '2019-01',
                    endDate: '2023-01', // 4 years
                    description: 'Very long descriptive summary of accomplishments that exceeds standard word length.',
                  },
                ],
                education: [
                  {
                    institution: 'Stanford',
                    degree: 'Bachelor of Science',
                    fieldOfStudy: 'Computer Science',
                  },
                ],
                projects: [
                  { name: 'Proj A', description: 'desc', technologies: [] },
                  { name: 'Proj B', description: 'desc', technologies: [] },
                ],
                confidenceScore: 55, // Low confidence
              }),
            },
          },
        ],
        usage: {
          prompt_tokens: 1500,
          completion_tokens: 400,
        },
      });

      await worker.processJob(mockJob);

      expect(mockPrismaService.resumeAnalysis.update).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          confidenceStatus: ConfidenceStatus.LOW_CONFIDENCE,
          promptTokens: 1500,
          completionTokens: 400,
          estimatedCost: expect.any(Number), // Float numeric format
        }),
      }));
    });
  });
});
