import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';
import { User, UserProfile, Skill, Experience, Education, AuditAction, Role } from '@prisma/client';
import * as crypto from 'crypto';

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private auditService: AuditService,
  ) {}

  async findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findFirst({
      where: { email, deletedAt: null },
    });
  }

  async findById(id: string): Promise<User | null> {
    return this.prisma.user.findFirst({
      where: { id, deletedAt: null },
    });
  }

  async create(data: any): Promise<User> {
    const user = await this.prisma.user.create({ data });
    await this.prisma.userProfile.create({
      data: { userId: user.id },
    });
    return user;
  }

  async markEmailAsVerified(userId: string): Promise<User> {
    return this.prisma.user.update({
      where: { id: userId },
      data: { isEmailVerified: true },
    });
  }

  async updatePassword(userId: string, passwordHash: string): Promise<User> {
    return this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
  }

  async getProfile(userId: string): Promise<any> {
    let profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      include: { skills: true, experience: true, education: true },
    });

    if (!profile) {
      profile = await this.prisma.userProfile.create({
        data: { userId },
        include: { skills: true, experience: true, education: true },
      });
    }
    return profile;
  }

  async updateProfile(userId: string, data: any): Promise<UserProfile> {
    const profile = await this.prisma.userProfile.findUnique({ where: { userId } });
    if (!profile) {
      throw new NotFoundException('Profile not found');
    }

    const updatedProfile = await this.prisma.userProfile.update({
      where: { userId },
      data: {
        firstName: data.firstName,
        lastName: data.lastName,
        bio: data.bio,
        headline: data.headline,
        currentPosition: data.currentPosition,
        yearsOfExperience: data.yearsOfExperience,
        themePreference: data.themePreference,
      },
    });

    await this.recalculateProfileCompletion(userId);
    await this.auditService.log(AuditAction.PROFILE_UPDATE, userId, { fields: Object.keys(data) });
    return this.getProfile(userId);
  }

  async addSkill(userId: string, skillName: string): Promise<Skill> {
    const profile = await this.getProfile(userId);
    
    const exists = await this.prisma.skill.findFirst({
      where: { profileId: profile.id, name: skillName },
    });
    if (exists) {
      throw new BadRequestException('Skill already tagged');
    }

    const skill = await this.prisma.skill.create({
      data: {
        profileId: profile.id,
        name: skillName,
      },
    });

    await this.recalculateProfileCompletion(userId);
    await this.auditService.log(AuditAction.SKILL_ADDED, userId, { name: skillName });
    return skill;
  }

  async deleteSkill(userId: string, skillName: string): Promise<void> {
    const profile = await this.getProfile(userId);
    const skill = await this.prisma.skill.findFirst({
      where: { profileId: profile.id, name: skillName },
    });
    if (!skill) {
      throw new NotFoundException('Skill tag not found');
    }

    await this.prisma.skill.delete({ where: { id: skill.id } });
    await this.recalculateProfileCompletion(userId);
    await this.auditService.log(AuditAction.SKILL_DELETED, userId, { name: skillName });
  }

  async addExperience(userId: string, data: any): Promise<Experience> {
    const profile = await this.getProfile(userId);
    if (data.endDate && new Date(data.startDate) > new Date(data.endDate)) {
      throw new BadRequestException('Start date must be before end date');
    }

    const experience = await this.prisma.experience.create({
      data: {
        profileId: profile.id,
        company: data.company,
        role: data.role,
        startDate: new Date(data.startDate),
        endDate: data.endDate ? new Date(data.endDate) : null,
        description: data.description,
      },
    });

    await this.recalculateProfileCompletion(userId);
    await this.auditService.log(AuditAction.EXPERIENCE_ADDED, userId, { company: data.company });
    return experience;
  }

  async deleteExperience(userId: string, experienceId: string): Promise<void> {
    const profile = await this.getProfile(userId);
    const experience = await this.prisma.experience.findUnique({ where: { id: experienceId } });
    if (!experience || experience.profileId !== profile.id) {
      throw new NotFoundException('Experience record not found');
    }

    await this.prisma.experience.delete({ where: { id: experienceId } });
    await this.recalculateProfileCompletion(userId);
    await this.auditService.log(AuditAction.EXPERIENCE_DELETED, userId, { id: experienceId });
  }

  async addEducation(userId: string, data: any): Promise<Education> {
    const profile = await this.getProfile(userId);
    const education = await this.prisma.education.create({
      data: {
        profileId: profile.id,
        institution: data.institution,
        degree: data.degree,
        fieldOfStudy: data.fieldOfStudy,
        startDate: new Date(data.startDate),
        endDate: data.endDate ? new Date(data.endDate) : null,
      },
    });

    await this.recalculateProfileCompletion(userId);
    await this.auditService.log(AuditAction.EDUCATION_ADDED, userId, { institution: data.institution });
    return education;
  }

  async deleteEducation(userId: string, educationId: string): Promise<void> {
    const profile = await this.getProfile(userId);
    const education = await this.prisma.education.findUnique({ where: { id: educationId } });
    if (!education || education.profileId !== profile.id) {
      throw new NotFoundException('Education record not found');
    }

    await this.prisma.education.delete({ where: { id: educationId } });
    await this.recalculateProfileCompletion(userId);
    await this.auditService.log(AuditAction.EDUCATION_DELETED, userId, { id: educationId });
  }

  async recalculateProfileCompletion(userId: string): Promise<number> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      include: { skills: true, experience: true, education: true },
    });
    if (!profile) return 0;

    let score = 0;
    if (profile.firstName) score += 15;
    if (profile.lastName) score += 15;
    if (profile.bio) score += 10;
    if (profile.headline) score += 10;
    if (profile.currentPosition) score += 10;
    if (profile.yearsOfExperience !== null && profile.yearsOfExperience !== undefined) score += 10;
    if (profile.avatarUrl) score += 10;
    if (profile.skills.length > 0) score += 10;
    if (profile.experience.length > 0) score += 10;

    await this.prisma.userProfile.update({
      where: { userId },
      data: { profileCompletion: score },
    });

    return score;
  }

  async searchUsers(searchQuery: string, page = 1, limit = 10, includeDeleted = false): Promise<any> {
    // Prevent client from requesting huge limit values to avoid denial-of-service/performance hurts
    const maxLimit = Math.min(limit, 100);
    const skip = (page - 1) * maxLimit;
    
    const whereClause: any = {};
    if (!includeDeleted) {
      whereClause.deletedAt = null; // Standard search filters out soft deleted records
    }
    if (searchQuery) {
      whereClause.email = { contains: searchQuery, mode: 'insensitive' };
    }

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where: whereClause,
        skip,
        take: maxLimit,
        select: {
          id: true,
          email: true,
          role: true,
          deletedAt: true,
          createdAt: true,
        },
      }),
      this.prisma.user.count({ where: whereClause }),
    ]);

    return { users, total, page, limit: maxLimit };
  }

  async toggleUserStatus(userId: string, isActive: boolean, adminUserId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User account not found');
    }

    if (isActive) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { deletedAt: null },
      });
    } else {
      await this.prisma.user.update({
        where: { id: userId },
        data: { deletedAt: new Date() },
      });
    }

    await this.auditService.log(
      AuditAction.USER_STATUS_TOGGLED,
      adminUserId,
      { targetUserId: userId, isActive },
    );
  }

  async getAuditLogs(targetUserId: string, adminUserId: string): Promise<any[]> {
    // Fixed: Audit log query logs AUDIT_TRAIL_ACCESSED instead of PROFILE_UPDATE
    await this.auditService.log(AuditAction.AUDIT_TRAIL_ACCESSED, adminUserId, { targetUserId });
    return this.prisma.auditLog.findMany({
      where: { userId: targetUserId },
      orderBy: { createdAt: 'desc' },
    });
  }

  // --- SPLIT AVATAR UPLOAD CONTROL FLOW ---

  async generateAvatarUploadUrl(userId: string, filename: string, fileType: string): Promise<any> {
    if (!['image/jpeg', 'image/png'].includes(fileType)) {
      throw new BadRequestException('MIME type must be image/jpeg or image/png');
    }
    const bucketName = 'ai-interview-avatars';
    const key = `avatars/${userId}/${crypto.randomBytes(8).toString('hex')}-${filename}`;
    
    // TODO: virus scan hook setup
    // TODO: image resize pipeline integration
    // TODO: content inspection rules
    
    const uploadUrl = `https://s3.amazonaws.com/${bucketName}/${key}?signature=mock-signature-hash`;
    const avatarUrl = `https://cdn.ai-interview.com/${key}`;

    await this.auditService.log(AuditAction.AVATAR_UPLOAD_REQUEST, userId, { key });
    
    // Return URLs without updating database profile yet.
    return { uploadUrl, avatarUrl };
  }

  async confirmAvatarUpload(userId: string, avatarUrl: string): Promise<UserProfile> {
    const profile = await this.prisma.userProfile.update({
      where: { userId },
      data: { avatarUrl },
    });
    await this.recalculateProfileCompletion(userId);
    await this.auditService.log(AuditAction.AVATAR_UPLOAD_CONFIRMED, userId, { avatarUrl });
    return this.getProfile(userId);
  }
}
