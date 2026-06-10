import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/services/audit.service';
import { Role, AuditAction, User, Resume, InterviewSession, AnalysisStatus, SessionStatus } from '@prisma/client';

@Injectable()
export class AdminService {
  constructor(
    private prisma: PrismaService,
    private auditService: AuditService,
  ) {}

  async getDashboardSummary(): Promise<any> {
    const [
      totalUsers,
      activeUsers,
      verifiedUsers,
      blockedUsers,
      totalResumes,
      activeResumes,
      completedAnalyses,
      failedAnalyses,
      completedInterviews,
      failedInterviews,
      avgAtsScoreResult,
      avgInterviewScoreResult,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { deletedAt: null } }),
      this.prisma.user.count({ where: { isEmailVerified: true, deletedAt: null } }),
      this.prisma.user.count({ where: { deletedAt: { not: null } } }),
      this.prisma.resume.count(),
      this.prisma.resume.count({ where: { deletedAt: null } }),
      this.prisma.resumeAnalysis.count({ where: { status: AnalysisStatus.COMPLETED } }),
      this.prisma.resumeAnalysis.count({ where: { status: AnalysisStatus.FAILED } }),
      this.prisma.interviewSession.count({ where: { status: SessionStatus.COMPLETED } }),
      this.prisma.interviewSession.count({ where: { status: SessionStatus.FAILED } }),
      this.prisma.resumeAnalysis.aggregate({
        _avg: { atsScore: true },
        where: { status: AnalysisStatus.COMPLETED },
      }),
      this.prisma.interviewEvaluation.aggregate({
        _avg: { score: true },
      }),
    ]);

    return {
      users: {
        total: totalUsers,
        active: activeUsers,
        verified: verifiedUsers,
        blocked: blockedUsers,
      },
      resumes: {
        total: totalResumes,
        active: activeResumes,
      },
      analyses: {
        completed: completedAnalyses,
        failed: failedAnalyses,
      },
      interviews: {
        completed: completedInterviews,
        failed: failedInterviews,
      },
      averages: {
        atsScore: avgAtsScoreResult._avg.atsScore ? Math.round(avgAtsScoreResult._avg.atsScore) : 0,
        interviewScore: avgInterviewScoreResult._avg.score ? Math.round(avgInterviewScoreResult._avg.score) : 0,
      },
    };
  }

  async getCandidateFunnel(): Promise<any> {
    const [
      registered,
      uploadedResume,
      resumeAnalyzed,
      interviewStarted,
      interviewCompleted,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({
        where: { resumes: { some: {} } },
      }),
      this.prisma.user.count({
        where: { resumes: { some: { analyses: { some: { status: AnalysisStatus.COMPLETED } } } } },
      }),
      this.prisma.user.count({
        where: { interviewSessions: { some: {} } },
      }),
      this.prisma.user.count({
        where: { interviewSessions: { some: { status: SessionStatus.COMPLETED } } },
      }),
    ]);

    return {
      registered,
      uploadedResume,
      resumeAnalyzed,
      interviewStarted,
      interviewCompleted,
    };
  }

  async getAiPerformanceMetrics(): Promise<any> {
    // OpenAI cost today/this month
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    const [
      resumeAnalysisCount,
      interviewQuestionsCount,
      answerEvaluationsCount,
      analysisCostsToday,
      analysisCostsMonth,
      evaluationCostsToday,
      evaluationCostsMonth,
      allCompletedAnalyses,
      failedAnalyses,
      failedInterviews,
      totalInterviews,
    ] = await Promise.all([
      this.prisma.resumeAnalysis.count(),
      this.prisma.interviewQuestion.count(),
      this.prisma.interviewEvaluation.count(),
      // Cost groups
      this.prisma.resumeAnalysis.aggregate({
        _sum: { estimatedCost: true, promptTokens: true, completionTokens: true },
        where: { createdAt: { gte: startOfToday } },
      }),
      this.prisma.resumeAnalysis.aggregate({
        _sum: { estimatedCost: true, promptTokens: true, completionTokens: true },
        where: { createdAt: { gte: startOfMonth } },
      }),
      this.prisma.interviewEvaluation.aggregate({
        _sum: { estimatedCost: true, promptTokens: true, completionTokens: true },
        where: { createdAt: { gte: startOfToday } },
      }),
      this.prisma.interviewEvaluation.aggregate({
        _sum: { estimatedCost: true, promptTokens: true, completionTokens: true },
        where: { createdAt: { gte: startOfMonth } },
      }),
      // Response time helper (average duration of completed analyses)
      this.prisma.resumeAnalysis.findMany({
        where: { status: AnalysisStatus.COMPLETED, startedAt: { not: null }, completedAt: { not: null } },
        select: { startedAt: true, completedAt: true },
      }),
      this.prisma.resumeAnalysis.count({ where: { status: AnalysisStatus.FAILED } }),
      this.prisma.interviewSession.count({ where: { status: SessionStatus.FAILED } }),
      this.prisma.interviewSession.count(),
    ]);

    // Calculate average response time
    let totalTimeMs = 0;
    let countedJobs = 0;
    for (const job of allCompletedAnalyses) {
      if (job.startedAt && job.completedAt) {
        totalTimeMs += job.completedAt.getTime() - job.startedAt.getTime();
        countedJobs++;
      }
    }
    const averageResponseTime = countedJobs > 0 ? parseFloat((totalTimeMs / countedJobs / 1000).toFixed(2)) : 0.0;

    // Error rate
    const totalJobs = resumeAnalysisCount + totalInterviews;
    const failedJobs = failedAnalyses + failedInterviews;
    const errorRate = totalJobs > 0 ? parseFloat(((failedJobs / totalJobs) * 100).toFixed(2)) : 0.0;

    // Sum costs (convert decimal to number if needed)
    const costAnalysisToday = analysisCostsToday._sum.estimatedCost ? Number(analysisCostsToday._sum.estimatedCost) : 0;
    const costAnalysisMonth = analysisCostsMonth._sum.estimatedCost ? Number(analysisCostsMonth._sum.estimatedCost) : 0;
    const costEvalToday = evaluationCostsToday._sum.estimatedCost ? Number(evaluationCostsToday._sum.estimatedCost) : 0;
    const costEvalMonth = evaluationCostsMonth._sum.estimatedCost ? Number(evaluationCostsMonth._sum.estimatedCost) : 0;

    const costToday = parseFloat((costAnalysisToday + costEvalToday).toFixed(5));
    const costMonth = parseFloat((costAnalysisMonth + costEvalMonth).toFixed(5));

    // Tokens sum
    const promptTokensToday = (analysisCostsToday._sum.promptTokens || 0) + (evaluationCostsToday._sum.promptTokens || 0);
    const completionTokensToday = (analysisCostsToday._sum.completionTokens || 0) + (evaluationCostsToday._sum.completionTokens || 0);
    const promptTokensMonth = (analysisCostsMonth._sum.promptTokens || 0) + (evaluationCostsMonth._sum.promptTokens || 0);
    const completionTokensMonth = (analysisCostsMonth._sum.completionTokens || 0) + (evaluationCostsMonth._sum.completionTokens || 0);

    return {
      resumeAnalysisRequests: resumeAnalysisCount,
      interviewQuestionsGenerated: interviewQuestionsCount,
      answerEvaluations: answerEvaluationsCount,
      openaiCostToday: costToday,
      openaiCostThisMonth: costMonth,
      averageResponseTime, // in seconds
      errorRate, // percentage
      tokens: {
        today: {
          prompt: promptTokensToday,
          completion: completionTokensToday,
          total: promptTokensToday + completionTokensToday,
        },
        month: {
          prompt: promptTokensMonth,
          completion: completionTokensMonth,
          total: promptTokensMonth + completionTokensMonth,
        },
      },
    };
  }

  async getUsers(searchQuery?: string, roleFilter?: string, statusFilter?: string, page = 1, limit = 10): Promise<any> {
    const maxLimit = Math.min(limit, 100);
    const skip = (page - 1) * maxLimit;

    const whereClause: any = {};

    if (searchQuery) {
      whereClause.OR = [
        { email: { contains: searchQuery, mode: 'insensitive' } },
        {
          profile: {
            OR: [
              { firstName: { contains: searchQuery, mode: 'insensitive' } },
              { lastName: { contains: searchQuery, mode: 'insensitive' } },
            ],
          },
        },
      ];
    }

    if (roleFilter) {
      whereClause.role = roleFilter as Role;
    }

    if (statusFilter === 'active') {
      whereClause.deletedAt = null;
    } else if (statusFilter === 'blocked') {
      whereClause.deletedAt = { not: null };
    }

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where: whereClause,
        skip,
        take: maxLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          profile: true,
          _count: {
            select: {
              resumes: true,
              interviewSessions: true,
            },
          },
        },
      }),
      this.prisma.user.count({ where: whereClause }),
    ]);

    return { users, total, page, limit: maxLimit };
  }

  async getUserById(userId: string): Promise<any> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: {
          include: {
            skills: true,
            experience: true,
            education: true,
          },
        },
        resumes: {
          orderBy: { version: 'desc' },
        },
        interviewSessions: {
          orderBy: { createdAt: 'desc' },
          include: {
            feedback: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async updateUserStatus(userId: string, targetRole?: Role, isActive?: boolean, adminUser?: any): Promise<any> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Role Escalation Security: Regular Admins cannot change roles of other Admins or toggle Admin status
    if (adminUser.role === Role.ADMIN) {
      if (user.role === Role.ADMIN || user.role === Role.SUPER_ADMIN) {
        throw new BadRequestException('Security: Admins cannot modify status/roles of other administrators.');
      }
      if (targetRole && (targetRole === Role.ADMIN || targetRole === Role.SUPER_ADMIN)) {
        throw new BadRequestException('Security: Only Super Admins can promote users to Administrator roles.');
      }
    }

    const data: any = {};
    if (targetRole !== undefined) {
      data.role = targetRole;
    }

    if (isActive !== undefined) {
      data.deletedAt = isActive ? null : new Date();
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data,
    });

    await this.auditService.log(
      AuditAction.USER_STATUS_TOGGLED,
      adminUser.userId,
      { targetUserId: userId, roleUpdated: targetRole, isActiveUpdated: isActive },
    );

    return updated;
  }

  async getResumes(searchQuery?: string, statusFilter?: string, page = 1, limit = 10): Promise<any> {
    const maxLimit = Math.min(limit, 100);
    const skip = (page - 1) * maxLimit;

    const whereClause: any = { deletedAt: null };

    if (searchQuery) {
      whereClause.OR = [
        { fileName: { contains: searchQuery, mode: 'insensitive' } },
        { user: { email: { contains: searchQuery, mode: 'insensitive' } } },
      ];
    }

    if (statusFilter) {
      whereClause.status = statusFilter;
    }

    const [resumes, total] = await Promise.all([
      this.prisma.resume.findMany({
        where: whereClause,
        skip,
        take: maxLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: {
              email: true,
              profile: {
                select: { firstName: true, lastName: true },
              },
            },
          },
          analyses: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      }),
      this.prisma.resume.count({ where: whereClause }),
    ]);

    return { resumes, total, page, limit: maxLimit };
  }

  async getResumeById(resumeId: string): Promise<any> {
    const resume = await this.prisma.resume.findUnique({
      where: { id: resumeId },
      include: {
        user: {
          select: {
            email: true,
            profile: true,
          },
        },
        analyses: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!resume) {
      throw new NotFoundException('Resume not found');
    }

    return resume;
  }

  async getResumeAnalytics(): Promise<any> {
    const startOf30DaysAgo = new Date();
    startOf30DaysAgo.setDate(startOf30DaysAgo.getDate() - 30);
    startOf30DaysAgo.setHours(0, 0, 0, 0);

    const [
      avgAtsScoreResult,
      failedAnalyses,
      recentResumes,
      allCompletedAnalyses,
    ] = await Promise.all([
      this.prisma.resumeAnalysis.aggregate({
        _avg: { atsScore: true },
        where: { status: AnalysisStatus.COMPLETED },
      }),
      this.prisma.resumeAnalysis.count({
        where: { status: AnalysisStatus.FAILED },
      }),
      this.prisma.resume.findMany({
        where: { createdAt: { gte: startOf30DaysAgo }, deletedAt: null },
        select: { createdAt: true },
      }),
      this.prisma.resumeAnalysis.findMany({
        where: { status: AnalysisStatus.COMPLETED },
        select: { skills: true },
      }),
    ]);

    // Group uploads by day for the last 30 days
    const dailyUploadsMap = new Map<string, number>();
    for (let i = 0; i < 30; i++) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().split('T')[0];
      dailyUploadsMap.set(dateStr, 0);
    }

    for (const r of recentResumes) {
      const dateStr = r.createdAt.toISOString().split('T')[0];
      if (dailyUploadsMap.has(dateStr)) {
        dailyUploadsMap.set(dateStr, dailyUploadsMap.get(dateStr)! + 1);
      }
    }

    const uploadsPerDay = Array.from(dailyUploadsMap.entries())
      .map(([date, count]) => ({ date, count }))
      .reverse();

    // Top skills aggregation
    const skillsCountMap = new Map<string, number>();
    for (const analysis of allCompletedAnalyses) {
      const skills = (analysis.skills as string[]) || [];
      for (const skill of skills) {
        if (skill) {
          const normSkill = skill.trim();
          skillsCountMap.set(normSkill, (skillsCountMap.get(normSkill) || 0) + 1);
        }
      }
    }

    const topSkills = Array.from(skillsCountMap.entries())
      .map(([skill, count]) => ({ skill, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    return {
      averageAtsScore: avgAtsScoreResult._avg.atsScore ? Math.round(avgAtsScoreResult._avg.atsScore) : 0,
      failedAnalyses,
      uploadsPerDay,
      topSkills,
    };
  }

  async getInterviews(searchQuery?: string, techFilter?: string, diffFilter?: string, statusFilter?: string, page = 1, limit = 10): Promise<any> {
    const maxLimit = Math.min(limit, 100);
    const skip = (page - 1) * maxLimit;

    const whereClause: any = {};

    if (searchQuery) {
      whereClause.OR = [
        { technology: { contains: searchQuery, mode: 'insensitive' } },
        { user: { email: { contains: searchQuery, mode: 'insensitive' } } },
      ];
    }

    if (techFilter) {
      whereClause.technology = { contains: techFilter, mode: 'insensitive' };
    }

    if (diffFilter) {
      whereClause.difficulty = diffFilter;
    }

    if (statusFilter) {
      whereClause.status = statusFilter;
    }

    const [interviews, total] = await Promise.all([
      this.prisma.interviewSession.findMany({
        where: whereClause,
        skip,
        take: maxLimit,
        orderBy: { createdAt: 'desc' },
        include: {
          user: {
            select: {
              email: true,
              profile: {
                select: { firstName: true, lastName: true },
              },
            },
          },
          feedback: true,
        },
      }),
      this.prisma.interviewSession.count({ where: whereClause }),
    ]);

    return { interviews, total, page, limit: maxLimit };
  }

  async getInterviewById(sessionId: string): Promise<any> {
    const interview = await this.prisma.interviewSession.findUnique({
      where: { id: sessionId },
      include: {
        user: {
          select: {
            email: true,
            profile: true,
          },
        },
        questions: {
          orderBy: { createdAt: 'asc' },
          include: {
            responses: true,
            evaluations: true,
          },
        },
        feedback: true,
      },
    });

    if (!interview) {
      throw new NotFoundException('Interview session not found');
    }

    return interview;
  }

  async getInterviewAnalytics(): Promise<any> {
    const startOf30DaysAgo = new Date();
    startOf30DaysAgo.setDate(startOf30DaysAgo.getDate() - 30);
    startOf30DaysAgo.setHours(0, 0, 0, 0);

    const [
      completedSessions,
      avgEvaluationScores,
      allSessions,
      recentSessions,
    ] = await Promise.all([
      this.prisma.interviewSession.count({ where: { status: SessionStatus.COMPLETED } }),
      this.prisma.interviewEvaluation.aggregate({
        _avg: {
          correctness: true,
          completeness: true,
          clarity: true,
          depth: true,
          score: true,
        },
      }),
      this.prisma.interviewSession.findMany({
        select: { technology: true, difficulty: true },
      }),
      this.prisma.interviewSession.findMany({
        where: { createdAt: { gte: startOf30DaysAgo } },
        select: { createdAt: true },
      }),
    ]);

    // Averages breakdown
    const averageScores = {
      correctness: avgEvaluationScores._avg.correctness ? Math.round(avgEvaluationScores._avg.correctness) : 0,
      completeness: avgEvaluationScores._avg.completeness ? Math.round(avgEvaluationScores._avg.completeness) : 0,
      clarity: avgEvaluationScores._avg.clarity ? Math.round(avgEvaluationScores._avg.clarity) : 0,
      depth: avgEvaluationScores._avg.depth ? Math.round(avgEvaluationScores._avg.depth) : 0,
      overall: avgEvaluationScores._avg.score ? Math.round(avgEvaluationScores._avg.score) : 0,
    };

    // Popular technologies
    const techCounts = new Map<string, number>();
    const diffCounts = new Map<string, number>();

    for (const s of allSessions) {
      const tech = s.technology.trim();
      techCounts.set(tech, (techCounts.get(tech) || 0) + 1);

      const diff = s.difficulty;
      diffCounts.set(diff, (diffCounts.get(diff) || 0) + 1);
    }

    const popularTechnologies = Array.from(techCounts.entries())
      .map(([technology, count]) => ({ technology, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const difficultyDistribution = Array.from(diffCounts.entries()).map(([difficulty, count]) => ({
      difficulty,
      count,
    }));

    // Intervews Per Day for the last 30 days
    const dailyInterviewsMap = new Map<string, number>();
    for (let i = 0; i < 30; i++) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().split('T')[0];
      dailyInterviewsMap.set(dateStr, 0);
    }

    for (const s of recentSessions) {
      const dateStr = s.createdAt.toISOString().split('T')[0];
      if (dailyInterviewsMap.has(dateStr)) {
        dailyInterviewsMap.set(dateStr, dailyInterviewsMap.get(dateStr)! + 1);
      }
    }

    const interviewsPerDay = Array.from(dailyInterviewsMap.entries())
      .map(([date, count]) => ({ date, count }))
      .reverse();

    return {
      completedSessions,
      averageScores,
      popularTechnologies,
      difficultyDistribution,
      interviewsPerDay,
    };
  }

  async getAiCosts(): Promise<any> {
    const metrics = await this.getAiPerformanceMetrics();
    return {
      promptTokens: metrics.tokens.month.prompt,
      completionTokens: metrics.tokens.month.completion,
      estimatedCost: metrics.openaiCostThisMonth,
      dailyCost: metrics.openaiCostToday,
    };
  }

  async getAuditLogs(searchQuery?: string, actionFilter?: string, startDate?: string, endDate?: string, page = 1, limit = 20): Promise<any> {
    const maxLimit = Math.min(limit, 100);
    const skip = (page - 1) * maxLimit;

    const whereClause: any = {};

    if (actionFilter) {
      whereClause.action = actionFilter as AuditAction;
    }

    if (startDate || endDate) {
      whereClause.createdAt = {};
      if (startDate) {
        whereClause.createdAt.gte = new Date(startDate);
      }
      if (endDate) {
        whereClause.createdAt.lte = new Date(endDate);
      }
    }

    if (searchQuery) {
      whereClause.OR = [
        { userId: { contains: searchQuery, mode: 'insensitive' } },
        { metadata: { path: ['targetUserId'], equals: searchQuery } },
        { metadata: { path: ['email'], contains: searchQuery } },
      ];
    }

    const [logs, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where: whereClause,
        skip,
        take: maxLimit,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.auditLog.count({ where: whereClause }),
    ]);

    return { logs, total, page, limit: maxLimit };
  }
}
