import { Test, TestingModule } from '@nestjs/testing';
import { AuditService } from './audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditAction } from '@prisma/client';

describe('AuditService', () => {
  let service: AuditService;
  let prisma: PrismaService;

  const mockPrismaService = {
    auditLog: {
      create: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuditService,
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get<AuditService>(AuditService);
    prisma = module.get<PrismaService>(PrismaService);
    jest.clearAllMocks();
  });

  it('should log an audit action successfully with metadata', async () => {
    mockPrismaService.auditLog.create.mockResolvedValue({ id: 'log-1' });

    await service.log(AuditAction.LOGIN_SUCCESS, 'user-1', { device: 'mobile' });

    expect(mockPrismaService.auditLog.create).toHaveBeenCalledWith({
      data: {
        action: AuditAction.LOGIN_SUCCESS,
        userId: 'user-1',
        metadata: JSON.stringify({ device: 'mobile' }),
      },
    });
  });

  it('should log an audit action successfully without metadata', async () => {
    mockPrismaService.auditLog.create.mockResolvedValue({ id: 'log-2' });

    await service.log(AuditAction.LOGIN_FAILED, null);

    expect(mockPrismaService.auditLog.create).toHaveBeenCalledWith({
      data: {
        action: AuditAction.LOGIN_FAILED,
        userId: null,
        metadata: null,
      },
    });
  });
});
