import { Test, TestingModule } from '@nestjs/testing';
import { AnswerEvaluatorService } from './answer-evaluator.service';
import { ConfigService } from '@nestjs/config';

describe('AnswerEvaluatorService', () => {
  let service: AnswerEvaluatorService;

  const mockConfigService = {
    get: jest.fn().mockImplementation((key: string) => {
      if (key === 'OPENAI_API_KEY') return 'mock-key';
      return null;
    }),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AnswerEvaluatorService,
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<AnswerEvaluatorService>(AnswerEvaluatorService);
    jest.clearAllMocks();
  });

  it('should evaluate answers using OpenAI', async () => {
    const mockOpenAiResponse = {
      choices: [
        {
          message: {
            content: JSON.stringify({
              overall: 80,
              correctness: 85,
              completeness: 75,
              clarity: 90,
              depth: 70,
              feedback: 'Good overview of signals.',
              strengths: ['Clear terminology'],
              weaknesses: ['Missed effect usage'],
              missedConcepts: ['effect'],
              recommendations: ['Study effect() API'],
              confidenceScore: 90,
            }),
          },
        },
      ],
      usage: {
        prompt_tokens: 100,
        completion_tokens: 50,
      },
    };
    jest.spyOn((service as any).openai.chat.completions, 'create').mockResolvedValue(mockOpenAiResponse as any);

    const res = await service.evaluateAnswer('Explain Angular Signals', ['reactivity', 'effect'], 'Signals provide granular reactivity.');
    expect(res.score).toEqual(80);
    expect(res.correctness).toEqual(85);
    expect(res.strengths).toContain('Clear terminology');
  });

  it('should fall back if OpenAI fails', async () => {
    jest.spyOn((service as any).openai.chat.completions, 'create').mockRejectedValue(new Error('OpenAI Failure'));

    const res = await service.evaluateAnswer('Explain Angular Signals', ['reactivity', 'effect'], 'Signals provide granular reactivity.');
    expect(res.score).toBeDefined();
    expect(res.feedback).toContain('Local validation report');
  });
});
