import { Module } from '@nestjs/common';
import { AdminService } from './admin.service';
import { AdminController } from './admin.controller';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';

@Module({
  providers: [AdminService, PrismaService, AuditService],
  controllers: [AdminController],
  exports: [AdminService],
})
export class AdminModule {}
