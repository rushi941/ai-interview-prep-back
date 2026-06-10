import { Test, TestingModule } from '@nestjs/testing';
import { InterviewService } from './interview.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../../common/services/audit.service';
import { QuestionGeneratorService } from './question-generator.service';
import { AnswerEvaluatorService } from './answer-evaluator.service';
import { ConfigService } from '@nestjs/config';
import { SessionStatus, InterviewType, DifficultyLevel } from '@prisma/client';

describe('InterviewService', () => {
  let service: InterviewService;
  let prisma: PrismaService;

  const mockPrismaService = {
    interviewSession: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      findUnique: jest.fn(),
    },
    interviewQuestion: {
      create: jest.fn(),
      findUnique: jest.fn(),
    },
    interviewResponse: {
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    interviewEvaluation: {
      create: jest.fn(),
    },
    interviewFeedback: {
      create: jest.fn(),
    },
  };

  const mockAuditService = {
    log: jest.fn(),
  };

  const mockGenerator = {
    generateQuestion: jest.fn(),
    promptVersion: 'v1.0-mock',
  };

  const mockEvaluator = {
    evaluateAnswer: jest.fn(),
    evaluationVersion: 'v1.0-mock',
  };

  const mockConfigService = {
    get: jest.fn().mockReturnValue('mock-key'),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InterviewService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: AuditService, useValue: mockAuditService },
        { provide: QuestionGeneratorService, useValue: mockGenerator },
        { provide: AnswerEvaluatorService, useValue: mockEvaluator },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<InterviewService>(InterviewService);
    prisma = module.get<PrismaService>(PrismaService);
    jest.clearAllMocks();
  });

  describe('startSession', () => {
    it('should start a session and generate the first question', async () => {
      mockPrismaService.interviewSession.findFirst.mockResolvedValue(null);
      mockPrismaService.interviewSession.create.mockResolvedValue({ id: 'session-123', status: SessionStatus.CREATED });
      mockGenerator.generateQuestion.mockResolvedValue({
        question: 'Explain Angular Signals',
        expectedConcepts: ['reactivity'],
        questionType: 'CONCEPTUAL',
        difficultyUsed: DifficultyLevel.ADVANCED,
        rankingScore: 90.0,
        isFollowUp: false,
        rankingReason: 'Initial question selection',
      });
      mockPrismaService.interviewQuestion.create.mockResolvedValue({ id: 'q-1', questionText: 'Explain Angular Signals' });
      mockPrismaService.interviewSession.update.mockResolvedValue({ id: 'session-123', status: SessionStatus.QUESTION_GENERATED, currentQuestionIndex: 1 });

      const dto = {
        technology: 'Angular',
        difficulty: DifficultyLevel.ADVANCED,
        interviewType: InterviewType.TECHNICAL,
      };

      const res = await service.startSession('user-1', dto);
      expect(res.session.status).toEqual(SessionStatus.QUESTION_GENERATED);
      expect(res.currentQuestion.questionText).toEqual('Explain Angular Signals');
      expect(mockGenerator.generateQuestion).toHaveBeenCalled();
    });
  });

  describe('submitAnswer', () => {
    it('should submit response and create evaluation details', async () => {
      mockPrismaService.interviewSession.findFirst.mockResolvedValue({ id: 'session-1', status: SessionStatus.QUESTION_GENERATED });
      mockPrismaService.interviewQuestion.findUnique.mockResolvedValue({ id: 'q-1', questionText: 'Explain Angular Signals', expectedConcepts: ['reactivity'], sessionId: 'session-1' });
      mockPrismaService.interviewResponse.findFirst.mockResolvedValue(null);
      mockPrismaService.interviewResponse.create.mockResolvedValue({ id: 'r-1', questionId: 'q-1' });
      mockEvaluator.evaluateAnswer.mockResolvedValue({
        score: 80,
        correctness: 80,
        completeness: 80,
        clarity: 80,
        depth: 80,
        feedback: 'Good',
        strengths: [],
        weaknesses: [],
        missedConcepts: [],
        recommendations: [],
      });
      mockPrismaService.interviewEvaluation.create.mockResolvedValue({ id: 'e-1', score: 80 });
      mockPrismaService.interviewSession.update.mockResolvedValue({ id: 'session-1', status: SessionStatus.EVALUATED });

      const res = await service.submitAnswer('user-1', 'session-1', { questionId: 'q-1', answer: 'Signals are cool.' });
      expect(res.session.status).toEqual(SessionStatus.EVALUATED);
      expect(res.evaluation.score).toEqual(80);
    });
  });
});
