import { Test, TestingModule } from '@nestjs/testing';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { Role } from '@prisma/client';
import { BadRequestException } from '@nestjs/common';

describe('AdminController', () => {
  let controller: AdminController;
  let service: AdminService;

  const mockAdminService = {
    getDashboardSummary: jest.fn(),
    getCandidateFunnel: jest.fn(),
    getAiPerformanceMetrics: jest.fn(),
    getUsers: jest.fn(),
    getUserById: jest.fn(),
    updateUserStatus: jest.fn(),
    getResumes: jest.fn(),
    getResumeById: jest.fn(),
    getResumeAnalytics: jest.fn(),
    getInterviews: jest.fn(),
    getInterviewById: jest.fn(),
    getInterviewAnalytics: jest.fn(),
    getAiCosts: jest.fn(),
    getAuditLogs: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [{ provide: AdminService, useValue: mockAdminService }],
    }).compile();

    controller = module.get<AdminController>(AdminController);
    service = module.get<AdminService>(AdminService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('getDashboardSummary', () => {
    it('should call service.getDashboardSummary', async () => {
      mockAdminService.getDashboardSummary.mockResolvedValue({ summary: 'data' });
      const result = await controller.getDashboardSummary();
      expect(service.getDashboardSummary).toHaveBeenCalled();
      expect(result).toEqual({ summary: 'data' });
    });
  });

  describe('updateUserStatus', () => {
    it('should throw BadRequestException if both role and isActive are missing', async () => {
      await expect(
        controller.updateUserStatus({ user: { userId: 'admin-id', role: Role.ADMIN } }, 'user-id', undefined, undefined),
      ).rejects.toThrow(BadRequestException);
    });

    it('should call service.updateUserStatus with correct parameters', async () => {
      mockAdminService.updateUserStatus.mockResolvedValue({ id: 'user-id', role: Role.SUPPORT });
      const mockReq = { user: { userId: 'admin-id', role: Role.ADMIN } };

      const result = await controller.updateUserStatus(mockReq, 'user-id', Role.SUPPORT, true);

      expect(service.updateUserStatus).toHaveBeenCalledWith('user-id', Role.SUPPORT, true, mockReq.user);
      expect(result).toEqual({ id: 'user-id', role: Role.SUPPORT });
    });
  });
});
