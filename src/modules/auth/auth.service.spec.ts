import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { UsersService } from '../users/users.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';
import { EmailService } from '../../common/services/email.service';
import { ConflictException, ForbiddenException, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { Role, AuditAction } from '@prisma/client';
import * as bcrypt from 'bcrypt';

jest.mock('bcrypt', () => ({
  genSalt: jest.fn().mockResolvedValue('salt'),
  hash: jest.fn().mockResolvedValue('hashed_pwd'),
  compare: jest.fn(),
}));

jest.mock('google-auth-library', () => {
  return {
    OAuth2Client: jest.fn().mockImplementation(() => {
      return {
        verifyIdToken: jest.fn().mockImplementation(({ idToken }) => {
          if (idToken === 'mock-google-token') {
            return Promise.resolve({
              getPayload: () => ({ email: 'candidate.google@gmail.com' }),
            });
          }
          return Promise.reject(new Error('Invalid token'));
        }),
      };
    }),
  };
});

describe('AuthService Extended Unit Tests', () => {
  let service: AuthService;

  const mockUsersService = {
    findByEmail: jest.fn(),
    create: jest.fn(),
    markEmailAsVerified: jest.fn(),
    updatePassword: jest.fn(),
  };

  const mockJwtService = {
    sign: jest.fn().mockReturnValue('mockToken'),
    decode: jest.fn().mockReturnValue({ sub: 'user-id-123' }),
  };

  const mockConfigService = {
    get: jest.fn((key: string): any => {
      if (key === 'JWT_SECRET') return 'secret-jwt-key-32-characters';
      if (key === 'JWT_REFRESH_SECRET') return 'refresh-secret-jwt-key-32-chars';
      if (key === 'GOOGLE_CLIENT_ID') return 'mock-google-client-id';
      if (key === 'NODE_ENV') return 'development';
      return null;
    }),
  };

  const mockPrismaService = {
    refreshToken: {
      create: jest.fn(),
      findUnique: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    session: {
      create: jest.fn().mockResolvedValue({ id: 'session-id' }),
      findUnique: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      findMany: jest.fn(),
    },
    emailVerificationToken: {
      create: jest.fn(),
      findUnique: jest.fn(),
      delete: jest.fn(),
    },
    passwordResetToken: {
      create: jest.fn(),
      findUnique: jest.fn(),
      delete: jest.fn(),
    },
  };

  const mockAuditService = { log: jest.fn() };
  const mockEmailService = { sendEmail: jest.fn() };

  beforeEach(async () => {
    mockConfigService.get.mockImplementation((key: string): any => {
      if (key === 'JWT_SECRET') return 'secret-jwt-key-32-characters';
      if (key === 'JWT_REFRESH_SECRET') return 'refresh-secret-jwt-key-32-chars';
      if (key === 'GOOGLE_CLIENT_ID') return 'mock-google-client-id';
      if (key === 'NODE_ENV') return 'development';
      return null;
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: mockUsersService },
        { provide: JwtService, useValue: mockJwtService },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: AuditService, useValue: mockAuditService },
        { provide: EmailService, useValue: mockEmailService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    jest.clearAllMocks();
  });

  describe('constructor config check', () => {
    it('should throw error if JWT_SECRET is missing', () => {
      mockConfigService.get.mockImplementation((key) => {
        if (key === 'JWT_REFRESH_SECRET') return 'some-refresh-key';
        return null;
      });
      expect(() => {
        new AuthService(mockUsersService as any, mockJwtService as any, mockConfigService as any, mockPrismaService as any, mockAuditService as any, mockEmailService as any);
      }).toThrow('JWT_SECRET is required');
    });

    it('should throw error if JWT_REFRESH_SECRET is missing', () => {
      mockConfigService.get.mockImplementation((key) => {
        if (key === 'JWT_SECRET') return 'some-key';
        return null;
      });
      expect(() => {
        new AuthService(mockUsersService as any, mockJwtService as any, mockConfigService as any, mockPrismaService as any, mockAuditService as any, mockEmailService as any);
      }).toThrow('JWT_REFRESH_SECRET is required');
    });
  });

  describe('register', () => {
    it('should throw ConflictException if email is already registered', async () => {
      mockUsersService.findByEmail.mockResolvedValue({ id: 'u-1' });
      await expect(service.register({ email: 'test@example.com', password: 'password' }))
        .rejects.toThrow(ConflictException);
    });

    it('should register a new user successfully and send email verification token', async () => {
      mockUsersService.findByEmail.mockResolvedValue(null);
      mockUsersService.create.mockResolvedValue({ id: 'u-1', email: 'test@example.com' });
      mockPrismaService.emailVerificationToken.create.mockResolvedValue({});

      const res = await service.register({ email: 'test@example.com', password: 'password' });

      expect(mockUsersService.create).toHaveBeenCalled();
      expect(mockPrismaService.emailVerificationToken.create).toHaveBeenCalled();
      expect(mockEmailService.sendEmail).toHaveBeenCalled();
      expect(res).toEqual({ id: 'u-1', email: 'test@example.com' });
    });
  });

  describe('verifyEmail', () => {
    it('should throw BadRequestException if verification token does not exist', async () => {
      mockPrismaService.emailVerificationToken.findUnique.mockResolvedValue(null);
      await expect(service.verifyEmail('invalid-token')).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException and delete token if verification token expired', async () => {
      const expiredToken = { id: 't-1', expiresAt: new Date(Date.now() - 1000), userId: 'u-1' };
      mockPrismaService.emailVerificationToken.findUnique.mockResolvedValue(expiredToken);

      await expect(service.verifyEmail('expired-token')).rejects.toThrow(new BadRequestException('Verification token expired'));
      expect(mockPrismaService.emailVerificationToken.delete).toHaveBeenCalledWith({ where: { id: 't-1' } });
    });

    it('should verify email and clean up token on success', async () => {
      const validToken = { id: 't-1', expiresAt: new Date(Date.now() + 10000), userId: 'u-1' };
      mockPrismaService.emailVerificationToken.findUnique.mockResolvedValue(validToken);

      await service.verifyEmail('valid-token');

      expect(mockUsersService.markEmailAsVerified).toHaveBeenCalledWith('u-1');
      expect(mockPrismaService.emailVerificationToken.delete).toHaveBeenCalledWith({ where: { id: 't-1' } });
      expect(mockAuditService.log).toHaveBeenCalledWith(AuditAction.EMAIL_VERIFIED, 'u-1');
    });
  });

  describe('login', () => {
    it('should throw UnauthorizedException if user not found', async () => {
      mockUsersService.findByEmail.mockResolvedValue(null);
      await expect(service.login({ email: 'wrong@gmail.com', password: 'pwd' }))
        .rejects.toThrow(UnauthorizedException);
      expect(mockAuditService.log).toHaveBeenCalledWith(AuditAction.LOGIN_FAILED, null, expect.any(Object));
    });

    it('should throw UnauthorizedException if password mismatch', async () => {
      mockUsersService.findByEmail.mockResolvedValue({ id: 'u-1', passwordHash: 'pwd' });
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(service.login({ email: 't@e.com', password: 'wrongpwd' }))
        .rejects.toThrow(UnauthorizedException);
      expect(mockAuditService.log).toHaveBeenCalledWith(AuditAction.LOGIN_FAILED, 'u-1', expect.any(Object));
    });

    it('should throw UnauthorizedException if email is not verified', async () => {
      mockUsersService.findByEmail.mockResolvedValue({ id: 'u-1', passwordHash: 'pwd', isEmailVerified: false });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      await expect(service.login({ email: 't@e.com', password: 'pwd' }))
        .rejects.toThrow(UnauthorizedException);
      expect(mockAuditService.log).toHaveBeenCalledWith(AuditAction.LOGIN_FAILED, 'u-1', expect.any(Object));
    });

    it('should create session and return tokens on success', async () => {
      mockUsersService.findByEmail.mockResolvedValue({ id: 'u-1', email: 't@e.com', role: Role.CANDIDATE, isEmailVerified: true });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      mockPrismaService.session.create.mockResolvedValue({ id: 'session-123' });

      const res = await service.login({ email: 't@e.com', password: 'pwd' }, 'agent', '1.1.1.1');

      expect(mockPrismaService.session.create).toHaveBeenCalled();
      expect(mockPrismaService.refreshToken.create).toHaveBeenCalled();
      expect(res).toEqual({
        accessToken: 'mockToken',
        refreshToken: 'mockToken',
        user: { id: 'u-1', email: 't@e.com', role: Role.CANDIDATE },
      });
    });
  });

  describe('Refresh Token Rotation (RTR)', () => {
    it('should throw ForbiddenException and revoke sessions if token is reused', async () => {
      mockPrismaService.refreshToken.findUnique.mockResolvedValue(null);
      await expect(service.refresh('stolen-token-value')).rejects.toThrow(ForbiddenException);
      expect(mockPrismaService.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-id-123' } });
    });

    it('should throw UnauthorizedException if session is expired', async () => {
      const expiredRecord = { id: 'rt-1', expiresAt: new Date(Date.now() - 1000) };
      mockPrismaService.refreshToken.findUnique.mockResolvedValue(expiredRecord);

      await expect(service.refresh('expired-token')).rejects.toThrow(UnauthorizedException);
      expect(mockPrismaService.refreshToken.delete).toHaveBeenCalledWith({ where: { id: 'rt-1' } });
    });

    it('should rotate token successfully if refresh token is valid', async () => {
      const mockRecord = {
        id: 'rt-1',
        expiresAt: new Date(Date.now() + 100000),
        session: { id: 's-1', userId: 'u-1', user: { email: 't@e.com', role: Role.CANDIDATE } },
      };
      mockPrismaService.refreshToken.findUnique.mockResolvedValue(mockRecord);

      const res = await service.refresh('valid-token');

      expect(mockPrismaService.refreshToken.delete).toHaveBeenCalledWith({ where: { id: 'rt-1' } });
      expect(mockPrismaService.refreshToken.create).toHaveBeenCalled();
      expect(res).toEqual({ accessToken: 'mockToken', refreshToken: 'mockToken' });
    });
  });

  describe('logout', () => {
    it('should revoke session and delete refresh token if token exists', async () => {
      mockPrismaService.refreshToken.findUnique.mockResolvedValue({ sessionId: 's-1' });
      mockPrismaService.session.findUnique.mockResolvedValue({ id: 's-1', userId: 'u-1' });

      await service.logout('some-token');

      expect(mockPrismaService.session.delete).toHaveBeenCalledWith({ where: { id: 's-1' } });
    });
  });

  describe('authenticateGoogle', () => {
    it('should authenticate mock google token and create user if not exists', async () => {
      mockUsersService.findByEmail.mockResolvedValue(null);
      mockUsersService.create.mockResolvedValue({ id: 'u-google', email: 'candidate.google@gmail.com', role: Role.CANDIDATE });
      mockPrismaService.session.create.mockResolvedValue({ id: 's-google' });

      const res = await service.authenticateGoogle('mock-google-token');

      expect(mockUsersService.create).toHaveBeenCalled();
      expect(res.user.email).toEqual('candidate.google@gmail.com');
    });

    it('should throw UnauthorizedException if real google token validation fails', async () => {
      await expect(service.authenticateGoogle('real-token')).rejects.toThrow(UnauthorizedException);
    });
  });

  describe('forgotPassword', () => {
    it('should return immediately if user not found', async () => {
      mockUsersService.findByEmail.mockResolvedValue(null);
      await service.forgotPassword('missing@gmail.com');
      expect(mockPrismaService.passwordResetToken.create).not.toHaveBeenCalled();
    });

    it('should generate reset token and send email if user found', async () => {
      mockUsersService.findByEmail.mockResolvedValue({ id: 'u-1', email: 'test@example.com' });
      await service.forgotPassword('test@example.com');

      expect(mockPrismaService.passwordResetToken.create).toHaveBeenCalled();
      expect(mockEmailService.sendEmail).toHaveBeenCalled();
    });
  });

  describe('resetPassword', () => {
    it('should throw BadRequestException if reset token does not exist', async () => {
      mockPrismaService.passwordResetToken.findUnique.mockResolvedValue(null);
      await expect(service.resetPassword({ token: 'invalid', password: 'new' })).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException and delete token if reset token expired', async () => {
      const expired = { id: 'rt-1', expiresAt: new Date(Date.now() - 1000) };
      mockPrismaService.passwordResetToken.findUnique.mockResolvedValue(expired);

      await expect(service.resetPassword({ token: 'expired', password: 'new' })).rejects.toThrow(BadRequestException);
      expect(mockPrismaService.passwordResetToken.delete).toHaveBeenCalledWith({ where: { id: 'rt-1' } });
    });

    it('should reset password, update DB, and delete token on success', async () => {
      const valid = { id: 'rt-1', expiresAt: new Date(Date.now() + 10000), userId: 'u-1' };
      mockPrismaService.passwordResetToken.findUnique.mockResolvedValue(valid);

      await service.resetPassword({ token: 'valid', password: 'NewPassword1!' });

      expect(mockUsersService.updatePassword).toHaveBeenCalledWith('u-1', 'hashed_pwd');
      expect(mockPrismaService.passwordResetToken.delete).toHaveBeenCalledWith({ where: { id: 'rt-1' } });
    });
  });

  describe('Session Management APIs', () => {
    describe('getSessions', () => {
      it('should retrieve all sessions for user', async () => {
        const mockSessions = [{ id: 's-1', userAgent: 'Chrome', ipAddress: '1.1.1.1' }];
        mockPrismaService.session.findMany.mockResolvedValue(mockSessions);

        const res = await service.getSessions('user-1');
        expect(res).toEqual(mockSessions);
      });
    });

    describe('deleteSession', () => {
      it('should throw BadRequestException if session not found or belongs to another user', async () => {
        mockPrismaService.session.findUnique.mockResolvedValue(null);
        await expect(service.deleteSession('user-1', 'session-1')).rejects.toThrow(BadRequestException);
      });

      it('should delete session successfully', async () => {
        mockPrismaService.session.findUnique.mockResolvedValue({ id: 's-1', userId: 'user-1' });
        await service.deleteSession('user-1', 's-1');
        expect(mockPrismaService.session.delete).toHaveBeenCalledWith({ where: { id: 's-1' } });
      });
    });

    describe('deleteAllSessions', () => {
      it('should delete all sessions for user', async () => {
        await service.deleteAllSessions('user-1');
        expect(mockPrismaService.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
      });
    });
  });
});
