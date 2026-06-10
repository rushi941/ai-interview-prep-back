import { Test, TestingModule } from '@nestjs/testing';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('UsersController', () => {
  let usersController: UsersController;
  let service: UsersService;

  const mockUsersService = {
    getProfile: jest.fn(),
    updateProfile: jest.fn(),
    addSkill: jest.fn(),
    deleteSkill: jest.fn(),
    addExperience: jest.fn(),
    deleteExperience: jest.fn(),
    addEducation: jest.fn(),
    deleteEducation: jest.fn(),
    generateAvatarUploadUrl: jest.fn(),
    confirmAvatarUpload: jest.fn(),
    searchUsers: jest.fn(),
    toggleUserStatus: jest.fn(),
    getAuditLogs: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        { provide: UsersService, useValue: mockUsersService },
      ],
    }).compile();

    usersController = module.get<UsersController>(UsersController);
    service = module.get<UsersService>(UsersService);
    jest.clearAllMocks();
  });

  const mockUserReq = { user: { userId: 'user-1' } };

  describe('UsersController', () => {
    describe('getProfile', () => {
      it('should return user profile details', async () => {
        mockUsersService.getProfile.mockResolvedValue({ id: 'p-1', firstName: 'John' });
        const res = await usersController.getProfile(mockUserReq);
        expect(service.getProfile).toHaveBeenCalledWith('user-1');
        expect(res).toEqual({ id: 'p-1', firstName: 'John' });
      });
    });

    describe('updateProfile', () => {
      it('should update profile and return details', async () => {
        const dto = { firstName: 'Jane', lastName: 'Doe', bio: 'new bio' };
        mockUsersService.updateProfile.mockResolvedValue({ id: 'p-1', ...dto });
        const res = await usersController.updateProfile(mockUserReq, dto);
        expect(service.updateProfile).toHaveBeenCalledWith('user-1', dto);
        expect(res).toEqual({ id: 'p-1', ...dto });
      });
    });

    describe('addSkill', () => {
      it('should call service addSkill', async () => {
        mockUsersService.addSkill.mockResolvedValue({ id: 's-1', name: 'Angular' });
        const res = await usersController.addSkill(mockUserReq, { name: 'Angular' });
        expect(service.addSkill).toHaveBeenCalledWith('user-1', 'Angular');
        expect(res).toEqual({ id: 's-1', name: 'Angular' });
      });
    });

    describe('deleteSkill', () => {
      it('should delete skill', async () => {
        mockUsersService.deleteSkill.mockResolvedValue(undefined);
        await usersController.deleteSkill(mockUserReq, 'Angular');
        expect(service.deleteSkill).toHaveBeenCalledWith('user-1', 'Angular');
      });
    });

    describe('addExperience', () => {
      it('should call service addExperience', async () => {
        const dto = { company: 'Acme', role: 'Engineer', startDate: '2020-01-01', endDate: '2021-01-01', description: 'worked' };
        mockUsersService.addExperience.mockResolvedValue({ id: 'e-1', ...dto });
        const res = await usersController.addExperience(mockUserReq, dto);
        expect(service.addExperience).toHaveBeenCalledWith('user-1', dto);
        expect(res).toEqual({ id: 'e-1', ...dto });
      });
    });

    describe('deleteExperience', () => {
      it('should call service deleteExperience', async () => {
        mockUsersService.deleteExperience.mockResolvedValue(undefined);
        await usersController.deleteExperience(mockUserReq, 'exp-123');
        expect(service.deleteExperience).toHaveBeenCalledWith('user-1', 'exp-123');
      });
    });

    describe('addEducation', () => {
      it('should call service addEducation', async () => {
        const dto = { institution: 'MIT', degree: 'MS', fieldOfStudy: 'CS', startDate: '2018-01-01', endDate: '2020-01-01' };
        mockUsersService.addEducation.mockResolvedValue({ id: 'edu-1', ...dto });
        const res = await usersController.addEducation(mockUserReq, dto);
        expect(service.addEducation).toHaveBeenCalledWith('user-1', dto);
        expect(res).toEqual({ id: 'edu-1', ...dto });
      });
    });

    describe('deleteEducation', () => {
      it('should call service deleteEducation', async () => {
        mockUsersService.deleteEducation.mockResolvedValue(undefined);
        await usersController.deleteEducation(mockUserReq, 'edu-123');
        expect(service.deleteEducation).toHaveBeenCalledWith('user-1', 'edu-123');
      });
    });

    describe('generateAvatarUploadUrl', () => {
      it('should call generateAvatarUploadUrl', async () => {
        const mockResult = { uploadUrl: 'https://s3/avatar', fileKey: 'key-1' };
        mockUsersService.generateAvatarUploadUrl.mockResolvedValue(mockResult);
        const res = await usersController.generateAvatarUploadUrl(mockUserReq, { filename: 'a.jpg', fileType: 'image/jpeg' });
        expect(service.generateAvatarUploadUrl).toHaveBeenCalledWith('user-1', 'a.jpg', 'image/jpeg');
        expect(res).toEqual(mockResult);
      });
    });

    describe('confirmAvatarUpload', () => {
      it('should call confirmAvatarUpload', async () => {
        mockUsersService.confirmAvatarUpload.mockResolvedValue({ id: 'p-1', avatarUrl: 'url-1' });
        const res = await usersController.confirmAvatarUpload(mockUserReq, { avatarUrl: 'url-1' });
        expect(service.confirmAvatarUpload).toHaveBeenCalledWith('user-1', 'url-1');
        expect(res).toEqual({ id: 'p-1', avatarUrl: 'url-1' });
      });
    });
  });
});
