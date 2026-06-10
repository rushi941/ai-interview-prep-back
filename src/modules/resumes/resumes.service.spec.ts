import { Test, TestingModule } from '@nestjs/testing';
import { ResumesService } from './resumes.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';
import { AnalysisService } from '../analysis/analysis.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AuditAction, ResumeStatus } from '@prisma/client';

describe('ResumesService Unit Tests', () => {
  let service: ResumesService;

  const mockPrismaService = {
    resume: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
  };

  const mockAuditService = {
    log: jest.fn(),
  };

  const mockAnalysisService = {
    triggerAnalysis: jest.fn().mockResolvedValue({}),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ResumesService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: AuditService, useValue: mockAuditService },
        { provide: AnalysisService, useValue: mockAnalysisService },
      ],
    }).compile();

    service = module.get<ResumesService>(ResumesService);
    jest.clearAllMocks();
    delete process.env.MAX_ACTIVE_RESUMES;
    delete process.env.MAX_RESUME_SIZE_MB;
  });

  describe('generateUploadUrl', () => {
    it('should throw BadRequestException for non-pdf files', async () => {
      await expect(service.generateUploadUrl('user-1', 'test.png', 'image/png', 100))
        .rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if file exceeds configurable size limit', async () => {
      process.env.MAX_RESUME_SIZE_MB = '2'; // Configured to 2MB limit
      const over2MB = 3 * 1024 * 1024;
      await expect(service.generateUploadUrl('user-1', 'test.pdf', 'application/pdf', over2MB))
        .rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if storage quota is reached', async () => {
      process.env.MAX_ACTIVE_RESUMES = '3'; // Limit to 3 resumes
      mockPrismaService.resume.count.mockResolvedValue(3); // Already at 3

      await expect(service.generateUploadUrl('user-1', 'test.pdf', 'application/pdf', 1000))
        .rejects.toThrow(new BadRequestException('Storage quota exceeded. Max 3 active resumes allowed per user.'));
    });

    it('should pre-create resume record in UPLOADING status and return S3 upload URL', async () => {
      mockPrismaService.resume.count.mockResolvedValue(2); // Quota not exceeded
      mockPrismaService.resume.create.mockResolvedValue({ id: 'r-uploading', status: ResumeStatus.UPLOADING });

      const res = await service.generateUploadUrl('user-1', 'test.pdf', 'application/pdf', 1000);

      expect(mockPrismaService.resume.create).toHaveBeenCalledWith({
        data: {
          userId: 'user-1',
          fileUrl: expect.stringContaining('resumes/user-1/'),
          fileName: 'test.pdf',
          fileSize: 1000,
          mimeType: 'application/pdf',
          status: ResumeStatus.UPLOADING,
          isActive: false,
          version: 0,
          uploadedFrom: 'WEB',
        },
      });
      expect(res).toHaveProperty('uploadUrl');
      expect(res).toHaveProperty('fileKey');
      expect(mockAuditService.log).toHaveBeenCalledWith(
        AuditAction.RESUME_UPLOAD_REQUEST,
        'user-1',
        expect.any(Object)
      );
    });
  });

  describe('confirmUpload', () => {
    beforeEach(() => {
      // Setup standard mock behavior
      mockPrismaService.resume.count.mockResolvedValue(0);
      mockPrismaService.resume.findFirst.mockImplementation((args: any) => {
        const where = args.where;
        if (where.fileHash) {
          return Promise.resolve(null); // No duplicate hash
        }
        if (where.status === ResumeStatus.UPLOADING) {
          return Promise.resolve({
            id: 'r-uploading',
            userId: 'user-1',
            fileUrl: where.fileUrl,
            status: ResumeStatus.UPLOADING,
          });
        }
        if (args.orderBy && args.orderBy.version === 'desc') {
          return Promise.resolve({ id: 'r2', version: 2 });
        }
        return Promise.resolve(null);
      });
      mockPrismaService.resume.update.mockImplementation((args: any) => Promise.resolve({
        id: args.where.id,
        ...args.data,
      }));
    });

    it('should throw BadRequestException if file exceeds configurable size limit on confirm', async () => {
      process.env.MAX_RESUME_SIZE_MB = '2'; // Configured to 2MB limit
      const over2MB = 3 * 1024 * 1024;
      await expect(service.confirmUpload('user-1', 'key.pdf', 'test.pdf', over2MB, 'application/pdf', 'hash-123'))
        .rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if storage quota is reached on confirm', async () => {
      process.env.MAX_ACTIVE_RESUMES = '5';
      mockPrismaService.resume.count.mockResolvedValue(5);

      await expect(service.confirmUpload('user-1', 'key.pdf', 'test.pdf', 1000, 'application/pdf', 'hash-123'))
        .rejects.toThrow(new BadRequestException('Storage quota exceeded. Max 5 active resumes allowed per user.'));
    });

    it('should throw BadRequestException if duplicate SHA-256 hash is detected', async () => {
      mockPrismaService.resume.findFirst.mockImplementation((args: any) => {
        const where = args.where;
        if (where.fileHash) {
          // Return duplicate resume
          return Promise.resolve({ id: 'dup-id', fileHash: 'duplicate-hash-123' });
        }
        return Promise.resolve(null);
      });

      await expect(service.confirmUpload('user-1', 'key.pdf', 'test.pdf', 1000, 'application/pdf', 'duplicate-hash-123'))
        .rejects.toThrow(new BadRequestException('A resume with the same content has already been uploaded.'));
    });

    it('should transition pre-created UPLOADING record to ACTIVE, increment version, and set others to inactive', async () => {
      const res = await service.confirmUpload(
        'user-1',
        'key.pdf',
        'test.pdf',
        1000,
        'application/pdf',
        'new-hash-456'
      );

      // Verify prior resumes deactivated
      expect(mockPrismaService.resume.updateMany).toHaveBeenCalledWith({
        where: { userId: 'user-1', isActive: true },
        data: { isActive: false },
      });

      // Verify UPLOADING record updated to ACTIVE
      expect(mockPrismaService.resume.update).toHaveBeenCalledWith({
        where: { id: 'r-uploading' },
        data: {
          fileHash: 'new-hash-456',
          status: ResumeStatus.ACTIVE,
          isActive: true,
          version: 3, // latest version (2) + 1
        },
      });

      expect(res.status).toEqual(ResumeStatus.ACTIVE);
      expect(res.isActive).toEqual(true);
      expect(res.version).toEqual(3);

      // Verify audit log
      expect(mockAuditService.log).toHaveBeenCalledWith(
        AuditAction.RESUME_UPLOAD_CONFIRMED,
        'user-1',
        expect.any(Object)
      );
    });

    it('should create a new ACTIVE record as fallback if pre-created UPLOADING record is missing', async () => {
      // Find UPLOADING returns null
      mockPrismaService.resume.findFirst.mockImplementation((args: any) => {
        const where = args.where;
        if (where.fileHash) return Promise.resolve(null);
        if (where.status === ResumeStatus.UPLOADING) return Promise.resolve(null);
        if (args.orderBy && args.orderBy.version === 'desc') return Promise.resolve(null);
        return Promise.resolve(null);
      });
      mockPrismaService.resume.create.mockResolvedValue({
        id: 'fallback-id',
        status: ResumeStatus.ACTIVE,
        version: 1,
      });

      const res = await service.confirmUpload(
        'user-1',
        'key.pdf',
        'test.pdf',
        1000,
        'application/pdf',
        'new-hash-456'
      );

      expect(mockPrismaService.resume.create).toHaveBeenCalledWith({
        data: {
          userId: 'user-1',
          fileUrl: 'https://cdn.ai-interview.com/key.pdf',
          fileName: 'test.pdf',
          fileSize: 1000,
          mimeType: 'application/pdf',
          fileHash: 'new-hash-456',
          status: ResumeStatus.ACTIVE,
          isActive: true,
          version: 1,
          uploadedFrom: 'WEB',
        },
      });
      expect(res.version).toEqual(1);
    });
    it('should throw BadRequestException if mimeType is not PDF on confirm', async () => {
      await expect(service.confirmUpload('user-1', 'key.png', 'test.png', 1000, 'image/png', 'hash-123'))
        .rejects.toThrow(new BadRequestException('Only PDF resumes are supported'));
    });
  });

  describe('getResumes', () => {
    it('should query only active/processing/analyzed resumes by default', async () => {
      mockPrismaService.resume.findMany.mockResolvedValue([{ id: 'r1', isActive: true, status: ResumeStatus.ACTIVE }]);
      const res = await service.getResumes('user-1');
      expect(mockPrismaService.resume.findMany).toHaveBeenCalledWith({
        where: {
          userId: 'user-1',
          isActive: true,
          deletedAt: null,
          status: { in: [ResumeStatus.ACTIVE, ResumeStatus.PROCESSING, ResumeStatus.ANALYZED] },
        },
        orderBy: { version: 'desc' },
      });
      expect(res.length).toEqual(1);
    });

    it('should query all non-deleted resumes (history) when requested', async () => {
      await service.getResumes('user-1', true);
      expect(mockPrismaService.resume.findMany).toHaveBeenCalledWith({
        where: {
          userId: 'user-1',
          deletedAt: null,
          status: { not: ResumeStatus.DELETED },
        },
        orderBy: { version: 'desc' },
      });
    });
  });

  describe('generateDownloadUrl', () => {
    it('should generate GET presigned URL for valid resume ID', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({
        id: 'r1',
        userId: 'user-1',
        fileUrl: 'https://cdn.ai-interview.com/resumes/user-1/file.pdf',
      });

      const res = await service.generateDownloadUrl('user-1', 'r1');
      expect(res.downloadUrl).toContain('mock-download-signature');
      expect(mockAuditService.log).toHaveBeenCalledWith(
        AuditAction.RESUME_DOWNLOADED,
        'user-1',
        { resumeId: 'r1' }
      );
    });

    it('should throw NotFoundException if resume is missing', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue(null);
      await expect(service.generateDownloadUrl('user-1', 'r-missing'))
        .rejects.toThrow(NotFoundException);
    });
  });

  describe('softDelete', () => {
    it('should update deletedAt, status to DELETED, and toggle isActive to false', async () => {
      mockPrismaService.resume.findFirst.mockResolvedValue({ id: 'r1', userId: 'user-1' });

      await service.softDelete('user-1', 'r1');

      expect(mockPrismaService.resume.update).toHaveBeenCalledWith({
        where: { id: 'r1' },
        data: {
          deletedAt: expect.any(Date),
          isActive: false,
          status: ResumeStatus.DELETED,
        },
      });
      expect(mockAuditService.log).toHaveBeenCalledWith(
        AuditAction.RESUME_DELETED,
        'user-1',
        { resumeId: 'r1' }
      );
    });
  });
});

