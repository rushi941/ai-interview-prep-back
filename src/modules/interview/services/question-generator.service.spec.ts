import { Test, TestingModule } from '@nestjs/testing';
import { QuestionGeneratorService } from './question-generator.service';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../prisma/prisma.service';
import { InterviewType, DifficultyLevel } from '@prisma/client';

describe('QuestionGeneratorService', () => {
  let service: QuestionGeneratorService;

  const mockConfigService = {
    get: jest.fn().mockImplementation((key: string) => {
      if (key === 'OPENAI_API_KEY') return 'mock-key';
      return null;
    }),
  };

  const mockPrismaService = {
    resumeAnalysis: {
      findUnique: jest.fn(),
    },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        QuestionGeneratorService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: PrismaService, useValue: mockPrismaService },
      ],
    }).compile();

    service = module.get<QuestionGeneratorService>(QuestionGeneratorService);
    jest.clearAllMocks();
  });

  it('should compile successfully and use OpenAI if configured', async () => {
    const mockOpenAiResponse = {
      choices: [
        {
          message: {
            content: JSON.stringify({
              question: 'Explain the Virtual DOM in React.',
              expectedConcepts: ['Virtual DOM', 'Reconciliation', 'Diffing'],
            }),
          },
        },
      ],
    };
    jest.spyOn((service as any).openai.chat.completions, 'create').mockResolvedValue(mockOpenAiResponse as any);

    const res = await service.generateQuestion('React', DifficultyLevel.ADVANCED, InterviewType.TECHNICAL);
    expect(res.question).toEqual('Explain the Virtual DOM in React.');
    expect(res.expectedConcepts).toContain('Reconciliation');
  });

  it('should fall back to standard question if OpenAI fails', async () => {
    jest.spyOn((service as any).openai.chat.completions, 'create').mockRejectedValue(new Error('API Error'));

    const res = await service.generateQuestion('Angular', DifficultyLevel.ADVANCED, InterviewType.TECHNICAL);
    expect(res.question).toBeDefined();
    expect(res.expectedConcepts).toBeDefined();
    expect(res.expectedConcepts.length).toBeGreaterThan(0);
  });
});
