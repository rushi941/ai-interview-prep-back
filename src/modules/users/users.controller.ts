import { Controller, Get, Patch, Post, Delete, Body, Param, Req, UseGuards } from '@nestjs/common';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { UpdateProfileDto, AddSkillDto, AddExperienceDto, AddEducationDto, RequestAvatarDto, ConfirmAvatarDto } from './users.dto';

@Controller('users')
@UseGuards(JwtAuthGuard)
export class UsersController {
  constructor(private usersService: UsersService) {}

  @Get('profile')
  async getProfile(@Req() req: any) {
    return this.usersService.getProfile(req.user.userId);
  }

  @Patch('profile')
  async updateProfile(@Req() req: any, @Body() body: UpdateProfileDto) {
    return this.usersService.updateProfile(req.user.userId, body);
  }

  @Post('profile/skills')
  async addSkill(@Req() req: any, @Body() body: AddSkillDto) {
    return this.usersService.addSkill(req.user.userId, body.name);
  }

  @Delete('profile/skills/:name')
  async deleteSkill(@Req() req: any, @Param('name') name: string) {
    await this.usersService.deleteSkill(req.user.userId, name);
  }

  @Post('profile/experience')
  async addExperience(@Req() req: any, @Body() body: AddExperienceDto) {
    return this.usersService.addExperience(req.user.userId, body);
  }

  @Delete('profile/experience/:id')
  async deleteExperience(@Req() req: any, @Param('id') id: string) {
    await this.usersService.deleteExperience(req.user.userId, id);
  }

  @Post('profile/education')
  async addEducation(@Req() req: any, @Body() body: AddEducationDto) {
    return this.usersService.addEducation(req.user.userId, body);
  }

  @Delete('profile/education/:id')
  async deleteEducation(@Req() req: any, @Param('id') id: string) {
    await this.usersService.deleteEducation(req.user.userId, id);
  }

  @Post('profile/avatar')
  async generateAvatarUploadUrl(@Req() req: any, @Body() body: RequestAvatarDto) {
    return this.usersService.generateAvatarUploadUrl(req.user.userId, body.filename, body.fileType);
  }

  @Post('profile/avatar/confirm')
  async confirmAvatarUpload(@Req() req: any, @Body() body: ConfirmAvatarDto) {
    return this.usersService.confirmAvatarUpload(req.user.userId, body.avatarUrl);
  }
}
