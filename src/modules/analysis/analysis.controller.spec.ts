import { Test, TestingModule } from '@nestjs/testing';
import { AnalysisController, AdminAnalysisController } from './analysis.controller';
import { AnalysisService } from './analysis.service';
import { AnalysisStatus } from '@prisma/client';
import { ExecutionContext } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';

describe('AnalysisController & AdminAnalysisController', () => {
  let controller: AnalysisController;
  let adminController: AdminAnalysisController;
  let service: AnalysisService;

  const mockAnalysisService = {
    triggerAnalysis: jest.fn(),
    getLatestAnalysis: jest.fn(),
    getAnalysisStatus: jest.fn(),
    getAnalysisHistory: jest.fn(),
    getQueueMetrics: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AnalysisController, AdminAnalysisController],
      providers: [
        { provide: AnalysisService, useValue: mockAnalysisService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<AnalysisController>(AnalysisController);
    adminController = module.get<AdminAnalysisController>(AdminAnalysisController);
    service = module.get<AnalysisService>(AnalysisService);
    jest.clearAllMocks();
  });

  describe('AnalysisController', () => {
    const mockUserReq = { user: { userId: 'user-123' } };
    const mockResumeId = 'resume-456';

    describe('analyze', () => {
      it('should trigger analysis with force=false and return enqueued status', async () => {
        const mockResult = { resumeId: mockResumeId, status: AnalysisStatus.QUEUED };
        mockAnalysisService.triggerAnalysis.mockResolvedValue(mockResult);

        const response = await controller.analyze(mockUserReq, mockResumeId);

        expect(service.triggerAnalysis).toHaveBeenCalledWith('user-123', mockResumeId, false);
        expect(response).toEqual({
          resumeId: mockResumeId,
          status: AnalysisStatus.QUEUED,
          message: 'Resume analysis job enqueued successfully.',
        });
      });
    });

    describe('reanalyze', () => {
      it('should trigger analysis with force=true and return enqueued status', async () => {
        const mockResult = { resumeId: mockResumeId, status: AnalysisStatus.QUEUED };
        mockAnalysisService.triggerAnalysis.mockResolvedValue(mockResult);

        const response = await controller.reanalyze(mockUserReq, mockResumeId);

        expect(service.triggerAnalysis).toHaveBeenCalledWith('user-123', mockResumeId, true);
        expect(response).toEqual({
          resumeId: mockResumeId,
          status: AnalysisStatus.QUEUED,
          message: 'Resume re-analysis job enqueued successfully.',
        });
      });
    });

    describe('getLatestAnalysis', () => {
      it('should retrieve latest completed analysis', async () => {
        const mockAnalysis = { id: 'a-1', resumeId: mockResumeId, status: AnalysisStatus.COMPLETED };
        mockAnalysisService.getLatestAnalysis.mockResolvedValue(mockAnalysis);

        const response = await controller.getLatestAnalysis(mockUserReq, mockResumeId);

        expect(service.getLatestAnalysis).toHaveBeenCalledWith('user-123', mockResumeId);
        expect(response).toEqual(mockAnalysis);
      });
    });

    describe('getAnalysisStatus', () => {
      it('should retrieve analysis status', async () => {
        const mockStatus = { resumeId: mockResumeId, status: AnalysisStatus.PROCESSING, errorMessage: null };
        mockAnalysisService.getAnalysisStatus.mockResolvedValue(mockStatus);

        const response = await controller.getAnalysisStatus(mockUserReq, mockResumeId);

        expect(service.getAnalysisStatus).toHaveBeenCalledWith('user-123', mockResumeId);
        expect(response).toEqual(mockStatus);
      });
    });

    describe('getAnalysisHistory', () => {
      it('should retrieve historical analysis list', async () => {
        const mockHistory = [
          { id: 'a-2', status: AnalysisStatus.COMPLETED },
          { id: 'a-1', status: AnalysisStatus.FAILED },
        ];
        mockAnalysisService.getAnalysisHistory.mockResolvedValue(mockHistory);

        const response = await controller.getAnalysisHistory(mockUserReq, mockResumeId);

        expect(service.getAnalysisHistory).toHaveBeenCalledWith('user-123', mockResumeId);
        expect(response).toEqual(mockHistory);
      });
    });
  });

  describe('AdminAnalysisController', () => {
    describe('getQueueMetrics', () => {
      it('should retrieve metrics counts from queue', async () => {
        const mockMetrics = { queued: 2, processing: 1, completed: 10, failed: 0, retrying: 1 };
        mockAnalysisService.getQueueMetrics.mockResolvedValue(mockMetrics);

        const response = await adminController.getQueueMetrics();

        expect(service.getQueueMetrics).toHaveBeenCalled();
        expect(response).toEqual(mockMetrics);
      });
    });
  });
});
