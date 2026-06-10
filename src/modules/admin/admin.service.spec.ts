import { Test, TestingModule } from '@nestjs/testing';
import { AdminService } from './admin.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';
import { Role, AnalysisStatus, SessionStatus } from '@prisma/client';
import { NotFoundException, BadRequestException } from '@nestjs/common';

describe('AdminService', () => {
  let service: AdminService;
  let prisma: PrismaService;

  const mockPrismaService = {
    user: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    resume: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    resumeAnalysis: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      aggregate: jest.fn(),
    },
    interviewSession: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    interviewQuestion: {
      count: jest.fn(),
    },
    interviewEvaluation: {
      count: jest.fn(),
      aggregate: jest.fn(),
    },
    auditLog: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
  };

  const mockAuditService = {
    log: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdminService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: AuditService, useValue: mockAuditService },
      ],
    }).compile();

    service = module.get<AdminService>(AdminService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getDashboardSummary', () => {
    it('should aggregate database counts correctly', async () => {
      mockPrismaService.user.count.mockResolvedValue(100);
      mockPrismaService.resume.count.mockResolvedValue(50);
      mockPrismaService.resumeAnalysis.count.mockResolvedValue(40);
      mockPrismaService.interviewSession.count.mockResolvedValue(30);
      mockPrismaService.resumeAnalysis.aggregate.mockResolvedValue({ _avg: { atsScore: 75 } });
      mockPrismaService.interviewEvaluation.aggregate.mockResolvedValue({ _avg: { score: 82 } });

      const result = await service.getDashboardSummary();

      expect(result.users.total).toBe(100);
      expect(result.resumes.total).toBe(50);
      expect(result.averages.atsScore).toBe(75);
      expect(result.averages.interviewScore).toBe(82);
    });
  });

  describe('updateUserStatus', () => {
    it('should throw NotFoundException if user does not exist', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue(null);

      await expect(
        service.updateUserStatus('nonexistent', Role.CANDIDATE, true, { role: Role.SUPER_ADMIN, userId: 'admin-id' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if admin tries to edit admin/superadmin roles', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue({ id: 'target-admin', role: Role.ADMIN });

      await expect(
        service.updateUserStatus('target-admin', Role.SUPER_ADMIN, true, { role: Role.ADMIN, userId: 'admin-id' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should successfully update user role and status', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue({ id: 'target-candidate', role: Role.CANDIDATE });
      mockPrismaService.user.update.mockResolvedValue({ id: 'target-candidate', role: Role.SUPPORT });

      const result = await service.updateUserStatus('target-candidate', Role.SUPPORT, true, {
        role: Role.SUPER_ADMIN,
        userId: 'super-admin-id',
      });

      expect(result.role).toBe(Role.SUPPORT);
      expect(mockPrismaService.user.update).toHaveBeenCalledWith({
        where: { id: 'target-candidate' },
        data: { role: Role.SUPPORT, deletedAt: null },
      });
    });
  });
});
