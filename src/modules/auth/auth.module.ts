import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { UsersModule } from '../users/users.module';
import { PrismaService } from '../../prisma/prisma.service';
import { JwtStrategy } from '../../common/guards/jwt.strategy';
import { EmailService } from '../../common/services/email.service';
import { AuditService } from '../../common/services/audit.service';

@Module({
  imports: [
    UsersModule,
    PassportModule,
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{
      ttl: 60000,
      limit: 100, // global baseline
    }]),
    JwtModule.register({}),
  ],
  providers: [AuthService, PrismaService, JwtStrategy, EmailService, AuditService],
  controllers: [AuthController],
})
export class AuthModule {}
