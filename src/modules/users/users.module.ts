import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';

@Module({
  providers: [UsersService, PrismaService, AuditService],
  controllers: [UsersController],
  exports: [UsersService],
})
export class UsersModule {}
