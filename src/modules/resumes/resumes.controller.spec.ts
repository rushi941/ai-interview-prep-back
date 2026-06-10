import { Test, TestingModule } from '@nestjs/testing';
import { ResumesController } from './resumes.controller';
import { ResumesService } from './resumes.service';
import { RequestResumeUploadDto, ConfirmResumeUploadDto } from './resumes.dto';

describe('ResumesController', () => {
  let controller: ResumesController;
  let service: ResumesService;

  const mockResumesService = {
    generateUploadUrl: jest.fn(),
    confirmUpload: jest.fn(),
    getResumes: jest.fn(),
    generateDownloadUrl: jest.fn(),
    softDelete: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ResumesController],
      providers: [
        { provide: ResumesService, useValue: mockResumesService },
      ],
    }).compile();

    controller = module.get<ResumesController>(ResumesController);
    service = module.get<ResumesService>(ResumesService);
    jest.clearAllMocks();
  });

  const mockUserReq = { user: { userId: 'user-1' } };

  describe('generateUploadUrl', () => {
    it('should generate S3 upload url', async () => {
      const mockResult = { uploadUrl: 'https://s3/upload', fileKey: 'key-1' };
      mockResumesService.generateUploadUrl.mockResolvedValue(mockResult);

      const dto: RequestResumeUploadDto = { filename: 'resume.pdf', fileType: 'application/pdf', fileSize: 1024 };
      const res = await controller.generateUploadUrl(mockUserReq, dto);

      expect(service.generateUploadUrl).toHaveBeenCalledWith('user-1', 'resume.pdf', 'application/pdf', 1024);
      expect(res).toEqual(mockResult);
    });
  });

  describe('confirmUpload', () => {
    it('should confirm S3 upload and create DB record', async () => {
      const mockResult = { id: 'r1', fileName: 'resume.pdf', status: 'ACTIVE' };
      mockResumesService.confirmUpload.mockResolvedValue(mockResult);

      const dto: ConfirmResumeUploadDto = {
        fileKey: 'key-1',
        fileName: 'resume.pdf',
        fileSize: 1024,
        mimeType: 'application/pdf',
        fileHash: 'sha-123',
      };
      const res = await controller.confirmUpload(mockUserReq, dto);

      expect(service.confirmUpload).toHaveBeenCalledWith('user-1', 'key-1', 'resume.pdf', 1024, 'application/pdf', 'sha-123');
      expect(res).toEqual(mockResult);
    });
  });

  describe('getResumes', () => {
    it('should query resumes list', async () => {
      const mockResult = [{ id: 'r1', fileName: 'resume.pdf' }];
      mockResumesService.getResumes.mockResolvedValue(mockResult);

      const res = await controller.getResumes(mockUserReq, 'true');
      expect(service.getResumes).toHaveBeenCalledWith('user-1', true);
      expect(res).toEqual(mockResult);
    });
  });

  describe('generateDownloadUrl', () => {
    it('should generate temporary S3 download link', async () => {
      const mockResult = { downloadUrl: 'https://s3/download' };
      mockResumesService.generateDownloadUrl.mockResolvedValue(mockResult);

      const res = await controller.generateDownloadUrl(mockUserReq, 'r1');
      expect(service.generateDownloadUrl).toHaveBeenCalledWith('user-1', 'r1');
      expect(res).toEqual(mockResult);
    });
  });

  describe('softDelete', () => {
    it('should call soft delete service', async () => {
      mockResumesService.softDelete.mockResolvedValue(undefined);
      await controller.softDelete(mockUserReq, 'r1');
      expect(service.softDelete).toHaveBeenCalledWith('user-1', 'r1');
    });
  });
});
