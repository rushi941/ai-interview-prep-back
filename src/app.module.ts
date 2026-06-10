import { Module } from '@nestjs/common';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { ResumesModule } from './modules/resumes/resumes.module';
import { AnalysisModule } from './modules/analysis/analysis.module';
import { InterviewModule } from './modules/interview/interview.module';
import { AdminModule } from './modules/admin/admin.module';

@Module({
  imports: [AuthModule, UsersModule, ResumesModule, AnalysisModule, InterviewModule, AdminModule],
})
export class AppModule {}
