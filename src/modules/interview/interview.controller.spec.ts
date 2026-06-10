import { Test, TestingModule } from '@nestjs/testing';
import { InterviewController } from './interview.controller';
import { InterviewService } from './services/interview.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { InterviewType, DifficultyLevel } from '@prisma/client';

describe('InterviewController', () => {
  let controller: InterviewController;
  let service: InterviewService;

  const mockInterviewService = {
    startSession: jest.fn(),
    getSession: jest.fn(),
    submitAnswer: jest.fn(),
    getNextQuestion: jest.fn(),
    completeSession: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [InterviewController],
      providers: [
        { provide: InterviewService, useValue: mockInterviewService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<InterviewController>(InterviewController);
    service = module.get<InterviewService>(InterviewService);
    jest.clearAllMocks();
  });

  const mockReq = { user: { userId: 'user-1' } };

  it('should start session', async () => {
    const dto = {
      technology: 'Angular',
      difficulty: DifficultyLevel.ADVANCED,
      interviewType: InterviewType.TECHNICAL,
    };
    mockInterviewService.startSession.mockResolvedValue({ success: true });
    const res = await controller.start(mockReq, dto);
    expect(res).toEqual({ success: true });
    expect(service.startSession).toHaveBeenCalledWith('user-1', dto);
  });

  it('should retrieve session state', async () => {
    mockInterviewService.getSession.mockResolvedValue({ id: 'session-1' });
    const res = await controller.getSession(mockReq, 'session-1');
    expect(res).toEqual({ id: 'session-1' });
    expect(service.getSession).toHaveBeenCalledWith('user-1', 'session-1');
  });

  it('should submit answer', async () => {
    const dto = { questionId: 'q-1', answer: 'This is my technical answer.' };
    mockInterviewService.submitAnswer.mockResolvedValue({ evaluated: true });
    const res = await controller.answer(mockReq, 'session-1', dto);
    expect(res).toEqual({ evaluated: true });
    expect(service.submitAnswer).toHaveBeenCalledWith('user-1', 'session-1', dto);
  });

  it('should request next question', async () => {
    mockInterviewService.getNextQuestion.mockResolvedValue({ question: 'next q' });
    const res = await controller.nextQuestion(mockReq, 'session-1');
    expect(res).toEqual({ question: 'next q' });
    expect(service.getNextQuestion).toHaveBeenCalledWith('user-1', 'session-1');
  });

  it('should retrieve results', async () => {
    mockInterviewService.getSession.mockResolvedValue({ results: [] });
    const res = await controller.results(mockReq, 'session-1');
    expect(res).toEqual({ results: [] });
    expect(service.getSession).toHaveBeenCalledWith('user-1', 'session-1');
  });

  it('should complete session', async () => {
    mockInterviewService.completeSession.mockResolvedValue({ completed: true });
    const res = await controller.complete(mockReq, 'session-1');
    expect(res).toEqual({ completed: true });
    expect(service.completeSession).toHaveBeenCalledWith('user-1', 'session-1');
  });
});
