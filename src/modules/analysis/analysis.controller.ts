import { Controller, Post, Get, Req, Param, UseGuards, HttpStatus, HttpCode } from '@nestjs/common';
import { AnalysisService } from './analysis.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '@prisma/client';

@Controller('resumes')
@UseGuards(JwtAuthGuard)
export class AnalysisController {
  constructor(private analysisService: AnalysisService) {}

  @Post(':id/analyze')
  @HttpCode(HttpStatus.ACCEPTED)
  async analyze(@Req() req: any, @Param('id') resumeId: string) {
    const analysis = await this.analysisService.triggerAnalysis(req.user.userId, resumeId, false);
    return {
      resumeId: analysis.resumeId,
      status: analysis.status,
      message: 'Resume analysis job enqueued successfully.',
    };
  }

  @Post(':id/reanalyze')
  @HttpCode(HttpStatus.ACCEPTED)
  async reanalyze(@Req() req: any, @Param('id') resumeId: string) {
    const analysis = await this.analysisService.triggerAnalysis(req.user.userId, resumeId, true);
    return {
      resumeId: analysis.resumeId,
      status: analysis.status,
      message: 'Resume re-analysis job enqueued successfully.',
    };
  }

  @Get(':id/analysis')
  async getLatestAnalysis(@Req() req: any, @Param('id') resumeId: string) {
    return this.analysisService.getLatestAnalysis(req.user.userId, resumeId);
  }

  @Get(':id/analysis/status')
  async getAnalysisStatus(@Req() req: any, @Param('id') resumeId: string) {
    return this.analysisService.getAnalysisStatus(req.user.userId, resumeId);
  }

  @Get(':id/analysis/history')
  async getAnalysisHistory(@Req() req: any, @Param('id') resumeId: string) {
    return this.analysisService.getAnalysisHistory(req.user.userId, resumeId);
  }
}

@Controller('admin/analysis-jobs')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.SUPER_ADMIN)
export class AdminAnalysisController {
  constructor(private analysisService: AnalysisService) {}

  @Get()
  async getQueueMetrics() {
    return this.analysisService.getQueueMetrics();
  }
}
