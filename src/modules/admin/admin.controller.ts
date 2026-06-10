import { Controller, Get, Patch, Req, Body, Query, Param, UseGuards, BadRequestException } from '@nestjs/common';
import { AdminService } from './admin.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '@prisma/client';

@Controller('admin')
@UseGuards(JwtAuthGuard, RolesGuard)
export class AdminController {
  constructor(private adminService: AdminService) {}

  @Get('dashboard')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getDashboardSummary() {
    return this.adminService.getDashboardSummary();
  }

  @Get('funnel')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getCandidateFunnel() {
    return this.adminService.getCandidateFunnel();
  }

  @Get('performance')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getAiPerformanceMetrics() {
    return this.adminService.getAiPerformanceMetrics();
  }

  @Get('users')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getUsers(
    @Query('search') search?: string,
    @Query('role') role?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const p = page ? parseInt(page, 10) : 1;
    const l = limit ? parseInt(limit, 10) : 10;
    return this.adminService.getUsers(search, role, status, p, l);
  }

  @Get('users/:id')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getUserById(@Param('id') id: string) {
    return this.adminService.getUserById(id);
  }

  @Patch('users/:id/status')
  @Roles(Role.ADMIN, Role.SUPER_ADMIN)
  async updateUserStatus(
    @Req() req: any,
    @Param('id') id: string,
    @Body('role') role?: Role,
    @Body('isActive') isActive?: boolean,
  ) {
    if (role === undefined && isActive === undefined) {
      throw new BadRequestException('Provide role or isActive state to update.');
    }
    return this.adminService.updateUserStatus(id, role, isActive, req.user);
  }

  @Get('resumes')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getResumes(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const p = page ? parseInt(page, 10) : 1;
    const l = limit ? parseInt(limit, 10) : 10;
    return this.adminService.getResumes(search, status, p, l);
  }

  @Get('resumes/:id')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getResumeById(@Param('id') id: string) {
    return this.adminService.getResumeById(id);
  }

  @Get('resume-analytics')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getResumeAnalytics() {
    return this.adminService.getResumeAnalytics();
  }

  @Get('interviews')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getInterviews(
    @Query('search') search?: string,
    @Query('technology') technology?: string,
    @Query('difficulty') difficulty?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const p = page ? parseInt(page, 10) : 1;
    const l = limit ? parseInt(limit, 10) : 10;
    return this.adminService.getInterviews(search, technology, difficulty, status, p, l);
  }

  @Get('interviews/:id')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getInterviewById(@Param('id') id: string) {
    return this.adminService.getInterviewById(id);
  }

  @Get('interview-analytics')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getInterviewAnalytics() {
    return this.adminService.getInterviewAnalytics();
  }

  @Get('ai-costs')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getAiCosts() {
    return this.adminService.getAiCosts();
  }

  @Get('audit-logs')
  @Roles(Role.SUPPORT, Role.ADMIN, Role.SUPER_ADMIN)
  async getAuditLogs(
    @Query('search') search?: string,
    @Query('action') action?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const p = page ? parseInt(page, 10) : 1;
    const l = limit ? parseInt(limit, 10) : 20;
    return this.adminService.getAuditLogs(search, action, startDate, endDate, p, l);
  }
}
