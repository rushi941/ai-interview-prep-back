import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { RegisterDto, LoginDto, GoogleLoginDto, ForgotPasswordDto, ResetPasswordDto } from './auth.dto';
import { Response, Request } from 'express';
import { UnauthorizedException } from '@nestjs/common';

// Mock throttler module
jest.mock('@nestjs/throttler', () => {
  return {
    ThrottlerGuard: jest.fn().mockImplementation(() => {
      return { canActivate: () => true };
    }),
    Throttle: () => () => {},
  };
});

describe('AuthController', () => {
  let controller: AuthController;
  let service: AuthService;

  const mockAuthService = {
    register: jest.fn(),
    verifyEmail: jest.fn(),
    login: jest.fn(),
    refresh: jest.fn(),
    logout: jest.fn(),
    authenticateGoogle: jest.fn(),
    forgotPassword: jest.fn(),
    resetPassword: jest.fn(),
    getSessions: jest.fn(),
    deleteSession: jest.fn(),
    deleteAllSessions: jest.fn(),
  };

  const mockResponse = {
    cookie: jest.fn(),
    clearCookie: jest.fn(),
  } as unknown as Response;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: mockAuthService },
      ],
    }).compile();

    controller = module.get<AuthController>(AuthController);
    service = module.get<AuthService>(AuthService);
    jest.clearAllMocks();
  });

  describe('register', () => {
    it('should register a new user', async () => {
      const dto: RegisterDto = { email: 'test@example.com', password: 'Password123!' };
      mockAuthService.register.mockResolvedValue({ id: 'u-1', email: 'test@example.com' });

      const res = await controller.register(dto);
      expect(service.register).toHaveBeenCalledWith(dto);
      expect(res).toEqual({ id: 'u-1', email: 'test@example.com' });
    });
  });

  describe('verifyEmail', () => {
    it('should confirm email verification token', async () => {
      mockAuthService.verifyEmail.mockResolvedValue(undefined);
      const res = await controller.verifyEmail('token-123');
      expect(service.verifyEmail).toHaveBeenCalledWith('token-123');
      expect(res).toEqual({ message: 'Email verified successfully' });
    });
  });

  describe('login', () => {
    it('should log in user and set cookie', async () => {
      const dto: LoginDto = { email: 't@e.com', password: 'pwd' };
      const reqMock = { headers: { 'user-agent': 'Chrome' }, ip: '1.2.3.4' } as unknown as Request;
      const loginResult = { accessToken: 'access-1', refreshToken: 'refresh-1', user: { id: 'u-1' } };
      mockAuthService.login.mockResolvedValue(loginResult);

      const res = await controller.login(dto, reqMock, mockResponse);

      expect(service.login).toHaveBeenCalledWith(dto, 'Chrome', '1.2.3.4');
      expect(mockResponse.cookie).toHaveBeenCalledWith('refresh_token', 'refresh-1', expect.any(Object));
      expect(res).toEqual({ accessToken: 'access-1', user: { id: 'u-1' } });
    });
  });

  describe('refresh', () => {
    it('should throw UnauthorizedException if cookie is missing', async () => {
      const reqMock = { cookies: {} } as unknown as Request;
      await expect(controller.refresh(reqMock, mockResponse)).rejects.toThrow(UnauthorizedException);
    });

    it('should rotate token and set cookie if token is valid', async () => {
      const reqMock = { cookies: { refresh_token: 'old-refresh' } } as unknown as Request;
      mockAuthService.refresh.mockResolvedValue({ accessToken: 'new-access', refreshToken: 'new-refresh' });

      const res = await controller.refresh(reqMock, mockResponse);

      expect(service.refresh).toHaveBeenCalledWith('old-refresh');
      expect(mockResponse.cookie).toHaveBeenCalledWith('refresh_token', 'new-refresh', expect.any(Object));
      expect(res).toEqual({ accessToken: 'new-access' });
    });
  });

  describe('logout', () => {
    it('should logout user and clear cookie', async () => {
      const reqMock = { cookies: { refresh_token: 'refresh-token' } } as unknown as Request;
      mockAuthService.logout.mockResolvedValue(undefined);

      await controller.logout(reqMock, mockResponse);

      expect(service.logout).toHaveBeenCalledWith('refresh-token');
      expect(mockResponse.clearCookie).toHaveBeenCalledWith('refresh_token');
    });

    it('should not call service logout if refresh token cookie is missing but still clear cookie', async () => {
      const reqMock = { cookies: {} } as unknown as Request;
      await controller.logout(reqMock, mockResponse);
      expect(service.logout).not.toHaveBeenCalled();
      expect(mockResponse.clearCookie).toHaveBeenCalledWith('refresh_token');
    });
  });

  describe('googleLogin', () => {
    it('should authenticate google oauth idToken', async () => {
      const dto: GoogleLoginDto = { idToken: 'google-token' };
      const reqMock = { headers: { 'user-agent': 'Safari' }, ip: '5.6.7.8' } as unknown as Request;
      const result = { accessToken: 'ac', refreshToken: 'rf', user: { id: 'u-1' } };
      mockAuthService.authenticateGoogle.mockResolvedValue(result);

      const res = await controller.googleLogin(dto, reqMock, mockResponse);

      expect(service.authenticateGoogle).toHaveBeenCalledWith('google-token', 'Safari', '5.6.7.8');
      expect(mockResponse.cookie).toHaveBeenCalledWith('refresh_token', 'rf', expect.any(Object));
      expect(res).toEqual({ accessToken: 'ac', user: { id: 'u-1' } });
    });
  });

  describe('forgotPassword', () => {
    it('should generate reset password token and link', async () => {
      mockAuthService.forgotPassword.mockResolvedValue(undefined);
      const dto: ForgotPasswordDto = { email: 't@e.com' };

      const res = await controller.forgotPassword(dto);

      expect(service.forgotPassword).toHaveBeenCalledWith('t@e.com');
      expect(res).toEqual({ message: 'If email exists, a password reset token has been generated.' });
    });
  });

  describe('resetPassword', () => {
    it('should set new password', async () => {
      mockAuthService.resetPassword.mockResolvedValue(undefined);
      const dto: ResetPasswordDto = { token: 'reset-token', password: 'NewPassword1!' };

      const res = await controller.resetPassword(dto);

      expect(service.resetPassword).toHaveBeenCalledWith(dto);
      expect(res).toEqual({ message: 'Password reset successfully' });
    });
  });

  describe('Session Management Controllers', () => {
    const mockUserReq = { user: { userId: 'user-1' } };

    describe('getSessions', () => {
      it('should return user sessions', async () => {
        const mockResult = [{ id: 's1', userAgent: 'Chrome' }];
        mockAuthService.getSessions.mockResolvedValue(mockResult);

        const res = await controller.getSessions(mockUserReq);

        expect(service.getSessions).toHaveBeenCalledWith('user-1');
        expect(res).toEqual(mockResult);
      });
    });

    describe('deleteSession', () => {
      it('should delete specified session', async () => {
        mockAuthService.deleteSession.mockResolvedValue(undefined);
        await controller.deleteSession(mockUserReq, 's1');
        expect(service.deleteSession).toHaveBeenCalledWith('user-1', 's1');
      });
    });

    describe('deleteAllSessions', () => {
      it('should delete all sessions except current', async () => {
        mockAuthService.deleteAllSessions.mockResolvedValue(undefined);
        await controller.deleteAllSessions(mockUserReq);
        expect(service.deleteAllSessions).toHaveBeenCalledWith('user-1');
      });
    });
  });
});
