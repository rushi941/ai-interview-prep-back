import { Controller, Post, Get, Delete, Body, Req, Param, Query, UseGuards, HttpCode, HttpStatus } from '@nestjs/common';
import { ResumesService } from './resumes.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RequestResumeUploadDto, ConfirmResumeUploadDto } from './resumes.dto';

@Controller('resumes')
@UseGuards(JwtAuthGuard)
export class ResumesController {
  constructor(private resumesService: ResumesService) {}

  @Post('upload')
  async generateUploadUrl(@Req() req: any, @Body() body: RequestResumeUploadDto) {
    return this.resumesService.generateUploadUrl(req.user.userId, body.filename, body.fileType, body.fileSize);
  }

  @Post('confirm')
  @HttpCode(HttpStatus.CREATED)
  async confirmUpload(@Req() req: any, @Body() body: ConfirmResumeUploadDto) {
    return this.resumesService.confirmUpload(req.user.userId, body.fileKey, body.fileName, body.fileSize, body.mimeType, body.fileHash);
  }

  @Get()
  async getResumes(@Req() req: any, @Query('includeHistory') includeHistory: string) {
    const history = includeHistory === 'true';
    return this.resumesService.getResumes(req.user.userId, history);
  }

  @Get(':id/download')
  async generateDownloadUrl(@Req() req: any, @Param('id') id: string) {
    return this.resumesService.generateDownloadUrl(req.user.userId, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async softDelete(@Req() req: any, @Param('id') id: string) {
    await this.resumesService.softDelete(req.user.userId, id);
  }
}
