import { Test, TestingModule } from '@nestjs/testing';
import { UsersService } from './users.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Role, AuditAction } from '@prisma/client';

describe('UsersService Unit Tests', () => {
  let service: UsersService;

  const mockPrismaService = {
    user: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      findMany: jest.fn(),
    },
    userProfile: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    skill: {
      findFirst: jest.fn(),
      create: jest.fn(),
      delete: jest.fn(),
    },
    experience: {
      create: jest.fn(),
      delete: jest.fn(),
      findUnique: jest.fn(),
    },
    education: {
      create: jest.fn(),
      delete: jest.fn(),
      findUnique: jest.fn(),
    },
    auditLog: {
      findMany: jest.fn(),
    },
  };

  const mockAuditService = { log: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: AuditService, useValue: mockAuditService },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
    jest.clearAllMocks();

    mockPrismaService.userProfile.findUnique.mockResolvedValue({
      id: 'p-1',
      skills: [],
      experience: [],
    });
  });

  describe('findByEmail and findById', () => {
    it('should find user by email', async () => {
      mockPrismaService.user.findFirst.mockResolvedValue({ id: 'u-1', email: 'test@example.com' });
      const res = await service.findByEmail('test@example.com');
      expect(res?.email).toEqual('test@example.com');
    });

    it('should find user by id', async () => {
      mockPrismaService.user.findFirst.mockResolvedValue({ id: 'u-1', email: 'test@example.com' });
      const res = await service.findById('u-1');
      expect(res?.id).toEqual('u-1');
    });
  });

  describe('create, markEmailAsVerified and updatePassword', () => {
    it('should create user and profile', async () => {
      mockPrismaService.user.create.mockResolvedValue({ id: 'u-1' });
      mockPrismaService.userProfile.create.mockResolvedValue({ id: 'p-1' });

      await service.create({ email: 'test@example.com' });
      expect(mockPrismaService.user.create).toHaveBeenCalled();
      expect(mockPrismaService.userProfile.create).toHaveBeenCalled();
    });

    it('should mark email as verified', async () => {
      mockPrismaService.user.update.mockResolvedValue({ id: 'u-1', isEmailVerified: true });
      await service.markEmailAsVerified('u-1');
      expect(mockPrismaService.user.update).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: { isEmailVerified: true },
      });
    });

    it('should update password', async () => {
      mockPrismaService.user.update.mockResolvedValue({ id: 'u-1' });
      await service.updatePassword('u-1', 'new_hash');
      expect(mockPrismaService.user.update).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: { passwordHash: 'new_hash' },
      });
    });
  });

  describe('Recalculate Profile Completion Engine', () => {
    it('should compute 0 for empty profile details', async () => {
      mockPrismaService.userProfile.findUnique.mockResolvedValue({
        firstName: null,
        lastName: null,
        bio: null,
        headline: null,
        currentPosition: null,
        yearsOfExperience: null,
        avatarUrl: null,
        skills: [],
        experience: [],
        education: [],
      });
      mockPrismaService.userProfile.update.mockResolvedValue({ id: 'p-1' });

      const res = await service.recalculateProfileCompletion('user-1');
      expect(res).toEqual(0);
    });

    it('should compute score based on present profile parameter weights', async () => {
      mockPrismaService.userProfile.findUnique.mockResolvedValue({
        firstName: 'John',
        lastName: 'Doe',
        bio: 'Developer bio',
        headline: 'Lead Developer',
        currentPosition: 'SDE',
        yearsOfExperience: 5,
        avatarUrl: 'https://cdn.com/logo.png',
        skills: [{ id: 's1', name: 'Angular' }],
        experience: [{ id: 'e1', company: 'Google' }],
        education: [],
      });
      mockPrismaService.userProfile.update.mockResolvedValue({ id: 'p-1' });

      const res = await service.recalculateProfileCompletion('user-1');
      expect(res).toEqual(100);
    });
  });

  describe('getProfile and updateProfile', () => {
    it('should create profile if not found', async () => {
      mockPrismaService.userProfile.findUnique.mockResolvedValue(null);
      mockPrismaService.userProfile.create.mockResolvedValue({ id: 'p-new' });

      const res = await service.getProfile('user-1');
      expect(mockPrismaService.userProfile.create).toHaveBeenCalled();
      expect(res).toEqual({ id: 'p-new' });
    });

    it('should throw NotFoundException if updating non-existing profile', async () => {
      mockPrismaService.userProfile.findUnique.mockResolvedValue(null);
      await expect(service.updateProfile('user-1', {})).rejects.toThrow(NotFoundException);
    });

    it('should update profile successfully', async () => {
      mockPrismaService.userProfile.findUnique.mockResolvedValue({
        id: 'p-1',
        skills: [],
        experience: [],
        education: [],
      });
      mockPrismaService.userProfile.update.mockResolvedValue({ id: 'p-1' });
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1', firstName: 'John' });

      const res = await service.updateProfile('user-1', { firstName: 'John' });
      expect(res.firstName).toEqual('John');
    });
  });

  describe('Skills management', () => {
    it('should throw BadRequestException if skill is already tagged', async () => {
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1' });
      mockPrismaService.skill.findFirst.mockResolvedValue({ id: 's-1' });

      await expect(service.addSkill('user-1', 'Angular')).rejects.toThrow(BadRequestException);
    });

    it('should add skill successfully', async () => {
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1' });
      mockPrismaService.skill.findFirst.mockResolvedValue(null);
      mockPrismaService.skill.create.mockResolvedValue({ id: 's-new' });

      const res = await service.addSkill('user-1', 'Angular');
      expect(res).toEqual({ id: 's-new' });
    });

    it('should throw NotFoundException if deleting non-existing skill', async () => {
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1' });
      mockPrismaService.skill.findFirst.mockResolvedValue(null);

      await expect(service.deleteSkill('user-1', 'React')).rejects.toThrow(NotFoundException);
    });

    it('should delete skill successfully', async () => {
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1' });
      mockPrismaService.skill.findFirst.mockResolvedValue({ id: 's-1' });

      await service.deleteSkill('user-1', 'React');
      expect(mockPrismaService.skill.delete).toHaveBeenCalledWith({ where: { id: 's-1' } });
    });
  });

  describe('Experience and Education management', () => {
    it('should throw BadRequestException if experience start date is after end date', async () => {
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1' });

      await expect(service.addExperience('user-1', {
        company: 'Google',
        role: 'SDE',
        startDate: '2026-06-09',
        endDate: '2025-06-09',
      })).rejects.toThrow(BadRequestException);
    });

    it('should add experience successfully', async () => {
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1' });
      mockPrismaService.experience.create.mockResolvedValue({ id: 'exp-1' });

      const res = await service.addExperience('user-1', {
        company: 'Google',
        role: 'SDE',
        startDate: '2020-01-01',
      });
      expect(res).toEqual({ id: 'exp-1' });
    });

    it('should throw NotFoundException if deleting non-existing experience', async () => {
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1' });
      mockPrismaService.experience.findUnique.mockResolvedValue(null);

      await expect(service.deleteExperience('user-1', 'exp-missing')).rejects.toThrow(NotFoundException);
    });

    it('should delete experience successfully', async () => {
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1' });
      mockPrismaService.experience.findUnique.mockResolvedValue({ id: 'exp-1', profileId: 'p-1' });

      await service.deleteExperience('user-1', 'exp-1');
      expect(mockPrismaService.experience.delete).toHaveBeenCalledWith({ where: { id: 'exp-1' } });
    });

    it('should add education successfully', async () => {
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1' });
      mockPrismaService.education.create.mockResolvedValue({ id: 'edu-1' });

      const res = await service.addEducation('user-1', {
        institution: 'MIT',
        degree: 'MS',
        startDate: '2018-01-01',
      });
      expect(res).toEqual({ id: 'edu-1' });
    });

    it('should throw NotFoundException if deleting non-existing education', async () => {
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1' });
      mockPrismaService.education.findUnique.mockResolvedValue(null);

      await expect(service.deleteEducation('user-1', 'edu-missing')).rejects.toThrow(NotFoundException);
    });

    it('should delete education successfully', async () => {
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1' });
      mockPrismaService.education.findUnique.mockResolvedValue({ id: 'edu-1', profileId: 'p-1' });

      await service.deleteEducation('user-1', 'edu-1');
      expect(mockPrismaService.education.delete).toHaveBeenCalledWith({ where: { id: 'edu-1' } });
    });
  });

  describe('searchUsers, toggleUserStatus, and getAuditLogs', () => {
    it('should search users with query', async () => {
      mockPrismaService.user.findMany.mockResolvedValue([{ id: 'u-1', email: 'test@example.com' }]);
      mockPrismaService.user.count.mockResolvedValue(1);

      const res = await service.searchUsers('test', 1, 10);
      expect(res.total).toEqual(1);
      expect(res.users[0].email).toEqual('test@example.com');
    });

    it('should throw NotFoundException on toggle status if user not found', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue(null);
      await expect(service.toggleUserStatus('u-missing', true, 'admin')).rejects.toThrow(NotFoundException);
    });

    it('should toggle user status to active', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue({ id: 'u-1' });
      await service.toggleUserStatus('u-1', true, 'admin');
      expect(mockPrismaService.user.update).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: { deletedAt: null },
      });
    });

    it('should toggle user status to inactive', async () => {
      mockPrismaService.user.findUnique.mockResolvedValue({ id: 'u-1' });
      await service.toggleUserStatus('u-1', false, 'admin');
      expect(mockPrismaService.user.update).toHaveBeenCalledWith({
        where: { id: 'u-1' },
        data: { deletedAt: expect.any(Date) },
      });
    });

    it('should log audit trail and return audit logs list', async () => {
      mockPrismaService.auditLog.findMany.mockResolvedValue([{ id: 'log-1' }]);
      const res = await service.getAuditLogs('u-target', 'admin');
      expect(res).toEqual([{ id: 'log-1' }]);
      expect(mockAuditService.log).toHaveBeenCalledWith(AuditAction.AUDIT_TRAIL_ACCESSED, 'admin', { targetUserId: 'u-target' });
    });
  });

  describe('Avatar upload controllers', () => {
    it('should throw BadRequestException if avatar fileType is not image/jpeg or image/png', async () => {
      await expect(service.generateAvatarUploadUrl('user-1', 'a.gif', 'image/gif')).rejects.toThrow(BadRequestException);
    });

    it('should generate avatar upload link successfully', async () => {
      const res = await service.generateAvatarUploadUrl('user-1', 'a.png', 'image/png');
      expect(res.uploadUrl).toContain('ai-interview-avatars');
      expect(res.avatarUrl).toContain('cdn.ai-interview.com');
    });

    it('should confirm avatar upload', async () => {
      mockPrismaService.userProfile.update.mockResolvedValue({ id: 'p-1', avatarUrl: 'url-1' });
      jest.spyOn(service, 'getProfile').mockResolvedValue({ id: 'p-1', avatarUrl: 'url-1' });

      const res = await service.confirmAvatarUpload('user-1', 'url-1');
      expect(res.avatarUrl).toEqual('url-1');
    });
  });
});
