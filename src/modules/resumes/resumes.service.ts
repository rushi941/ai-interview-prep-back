import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';
import { AuditAction, Resume, ResumeStatus } from '@prisma/client';
import { AnalysisService } from '../analysis/analysis.service';
import * as crypto from 'crypto';

@Injectable()
export class ResumesService {
  constructor(
    private prisma: PrismaService,
    private auditService: AuditService,
    private analysisService: AnalysisService,
  ) {}

  private getLimits() {
    const maxActiveResumes = parseInt(process.env.MAX_ACTIVE_RESUMES || '10', 10);
    const maxResumeSizeMb = parseInt(process.env.MAX_RESUME_SIZE_MB || '5', 10);
    return {
      maxActiveResumes,
      maxResumeSizeMb,
      maxResumeSizeBytes: maxResumeSizeMb * 1024 * 1024,
    };
  }

  async generateUploadUrl(userId: string, filename: string, fileType: string, fileSize: number): Promise<any> {
    if (fileType !== 'application/pdf') {
      throw new BadRequestException('Only PDF resumes are supported');
    }

    const { maxActiveResumes, maxResumeSizeMb, maxResumeSizeBytes } = this.getLimits();

    if (fileSize > maxResumeSizeBytes) {
      throw new BadRequestException(`File size exceeds the ${maxResumeSizeMb} MB limit`);
    }

    // Quota validation: check non-deleted active/processing/analyzed resumes
    const activeCount = await this.prisma.resume.count({
      where: {
        userId,
        deletedAt: null,
        status: { in: [ResumeStatus.ACTIVE, ResumeStatus.PROCESSING, ResumeStatus.ANALYZED] },
      },
    });

    if (activeCount >= maxActiveResumes) {
      throw new BadRequestException(`Storage quota exceeded. Max ${maxActiveResumes} active resumes allowed per user.`);
    }

    const bucketName = 'ai-interview-resumes';
    const fileKey = `resumes/${userId}/${crypto.randomBytes(8).toString('hex')}-${filename}`;
    const uploadUrl = `https://s3.amazonaws.com/${bucketName}/${fileKey}?signature=mock-resume-signature`;
    const fileUrl = `https://cdn.ai-interview.com/${fileKey}`;

    // Pre-create DB record in UPLOADING status
    await this.prisma.resume.create({
      data: {
        userId,
        fileUrl,
        fileName: filename,
        fileSize,
        mimeType: fileType,
        status: ResumeStatus.UPLOADING,
        isActive: false,
        version: 0,
        uploadedFrom: 'WEB',
      },
    });

    await this.auditService.log(AuditAction.RESUME_UPLOAD_REQUEST, userId, { fileKey, filename });

    return { uploadUrl, fileKey };
  }

  async confirmUpload(userId: string, fileKey: string, fileName: string, fileSize: number, mimeType: string, fileHash: string): Promise<Resume> {
    if (mimeType !== 'application/pdf') {
      throw new BadRequestException('Only PDF resumes are supported');
    }

    const { maxActiveResumes, maxResumeSizeMb, maxResumeSizeBytes } = this.getLimits();

    if (fileSize > maxResumeSizeBytes) {
      throw new BadRequestException(`File size exceeds the ${maxResumeSizeMb} MB limit`);
    }

    // Quota validation
    const activeCount = await this.prisma.resume.count({
      where: {
        userId,
        deletedAt: null,
        status: { in: [ResumeStatus.ACTIVE, ResumeStatus.PROCESSING, ResumeStatus.ANALYZED] },
      },
    });

    if (activeCount >= maxActiveResumes) {
      throw new BadRequestException(`Storage quota exceeded. Max ${maxActiveResumes} active resumes allowed per user.`);
    }

    // Duplicate detection based on SHA-256 (optimization check)
    const duplicate = await this.prisma.resume.findFirst({
      where: {
        userId,
        fileHash,
        deletedAt: null,
        status: { in: [ResumeStatus.ACTIVE, ResumeStatus.PROCESSING, ResumeStatus.ANALYZED] },
      },
    });

    if (duplicate) {
      throw new BadRequestException('A resume with the same content has already been uploaded.');
    }

    // Find the UPLOADING record
    const fileUrl = `https://cdn.ai-interview.com/${fileKey}`;
    let resume = await this.prisma.resume.findFirst({
      where: {
        userId,
        fileUrl,
        status: ResumeStatus.UPLOADING,
        deletedAt: null,
      },
    });

    const latestResume = await this.prisma.resume.findFirst({
      where: {
        userId,
        deletedAt: null,
        status: { in: [ResumeStatus.ACTIVE, ResumeStatus.PROCESSING, ResumeStatus.ANALYZED] },
      },
      orderBy: { version: 'desc' },
    });

    const nextVersion = latestResume ? latestResume.version + 1 : 1;

    // Set all previous active resumes to inactive
    await this.prisma.resume.updateMany({
      where: { userId, isActive: true },
      data: { isActive: false },
    });

    if (resume) {
      // Transition from UPLOADING to ACTIVE
      resume = await this.prisma.resume.update({
        where: { id: resume.id },
        data: {
          fileHash,
          status: ResumeStatus.ACTIVE,
          isActive: true,
          version: nextVersion,
        },
      });
    } else {
      // Fallback fallback if no pre-created record exists (e.g. tests or legacy API calls)
      resume = await this.prisma.resume.create({
        data: {
          userId,
          fileUrl,
          fileName,
          fileSize,
          mimeType,
          fileHash,
          status: ResumeStatus.ACTIVE,
          isActive: true,
          version: nextVersion,
          uploadedFrom: 'WEB',
        },
      });
    }

    await this.auditService.log(AuditAction.RESUME_UPLOAD_CONFIRMED, userId, { resumeId: resume.id, version: nextVersion });

    // Trigger auto resume analysis
    try {
      await this.analysisService.triggerAnalysis(userId, resume.id);
    } catch (err: any) {
      console.warn(`Failed to auto-trigger resume analysis for resume ${resume.id}: ${err.message}`);
    }

    return resume;
  }

  async getResumes(userId: string, includeHistory = false): Promise<Resume[]> {
    const whereClause: any = { userId, deletedAt: null };
    if (!includeHistory) {
      whereClause.isActive = true;
      whereClause.status = { in: [ResumeStatus.ACTIVE, ResumeStatus.PROCESSING, ResumeStatus.ANALYZED] };
    } else {
      // Exclude soft-deleted ones, showing UPLOADING, ACTIVE, PROCESSING, ANALYZED, FAILED
      whereClause.status = { not: ResumeStatus.DELETED };
    }

    const resumes = await this.prisma.resume.findMany({
      where: whereClause,
      orderBy: { version: 'desc' },
    });

    for (const r of resumes) {
      if (r.status === ResumeStatus.ACTIVE) {
        try {
          await this.analysisService.triggerAnalysis(userId, r.id);
          r.status = ResumeStatus.PROCESSING;
        } catch (err: any) {
          // If a job is already active or triggering fails, we safely ignore it
        }
      }
    }

    return resumes;
  }

  async getResumeById(userId: string, id: string): Promise<Resume> {
    const resume = await this.prisma.resume.findFirst({
      where: { id, userId, deletedAt: null },
    });
    if (!resume) {
      throw new NotFoundException('Resume not found');
    }
    return resume;
  }

  async generateDownloadUrl(userId: string, id: string): Promise<any> {
    const resume = await this.getResumeById(userId, id);
    // Presigned download URL
    const downloadUrl = `${resume.fileUrl}?signature=mock-download-signature&expires=900`;

    await this.auditService.log(AuditAction.RESUME_DOWNLOADED, userId, { resumeId: id });

    return { downloadUrl };
  }

  async softDelete(userId: string, id: string): Promise<void> {
    const resume = await this.getResumeById(userId, id);

    await this.prisma.resume.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        isActive: false,
        status: ResumeStatus.DELETED,
      },
    });

    await this.auditService.log(AuditAction.RESUME_DELETED, userId, { resumeId: id });
  }
}

