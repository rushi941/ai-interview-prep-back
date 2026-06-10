import { Controller, Post, Get, Body, Req, Param, UseGuards, HttpStatus, HttpCode } from '@nestjs/common';
import { InterviewService } from './services/interview.service';
import { StartInterviewDto, AnswerSubmissionDto } from './dto/interview.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

@Controller('interviews')
@UseGuards(JwtAuthGuard)
export class InterviewController {
  constructor(private readonly service: InterviewService) {}

  @Get()
  async getSessionsList(@Req() req: any) {
    return this.service.getSessionsList(req.user.userId);
  }

  @Post('start')
  @HttpCode(HttpStatus.CREATED)
  async start(@Req() req: any, @Body() dto: StartInterviewDto) {
    return this.service.startSession(req.user.userId, dto);
  }

  @Get(':sessionId')
  async getSession(@Req() req: any, @Param('sessionId') sessionId: string) {
    return this.service.getSession(req.user.userId, sessionId);
  }

  @Post(':sessionId/answer')
  @HttpCode(HttpStatus.OK)
  async answer(
    @Req() req: any,
    @Param('sessionId') sessionId: string,
    @Body() dto: AnswerSubmissionDto,
  ) {
    return this.service.submitAnswer(req.user.userId, sessionId, dto);
  }

  @Post(':sessionId/next-question')
  @HttpCode(HttpStatus.OK)
  async nextQuestion(@Req() req: any, @Param('sessionId') sessionId: string) {
    return this.service.getNextQuestion(req.user.userId, sessionId);
  }

  @Get(':sessionId/results')
  async results(@Req() req: any, @Param('sessionId') sessionId: string) {
    return this.service.getSession(req.user.userId, sessionId);
  }

  @Post(':sessionId/complete')
  @HttpCode(HttpStatus.OK)
  async complete(@Req() req: any, @Param('sessionId') sessionId: string) {
    return this.service.completeSession(req.user.userId, sessionId);
  }
}
