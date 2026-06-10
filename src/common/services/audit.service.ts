import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditAction } from '@prisma/client';

@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}

  async log(action: AuditAction, userId: string | null, metadata?: any): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        action,
        userId,
        metadata: metadata ? JSON.stringify(metadata) : null,
      },
    });
    console.log(`[Audit Log] Action: ${action}, User: ${userId || 'ANONYMOUS'}`);
  }
}
