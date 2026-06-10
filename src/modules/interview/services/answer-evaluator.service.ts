import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OpenAI } from 'openai';

export interface EvaluationResult {
  score: number;
  correctness: number;
  completeness: number;
  clarity: number;
  depth: number;
  feedback: string;
  strengths: string[];
  weaknesses: string[];
  missedConcepts: string[];
  recommendations: string[];
  promptTokens: number;
  completionTokens: number;
  estimatedCost: number;
  confidenceScore: number;
  evaluationVersion: string;
}

@Injectable()
export class AnswerEvaluatorService {
  private openai: OpenAI;
  public readonly evaluationVersion = 'v1.0-openai';

  constructor(private configService: ConfigService) {
    const apiKey = this.configService.get<string>('OPENAI_API_KEY') || 'mock-key';
    this.openai = new OpenAI({ apiKey });
  }

  async evaluateAnswer(
    questionText: string,
    expectedConcepts: string[],
    answerText: string,
  ): Promise<EvaluationResult> {
    const systemPrompt = `You are an expert technical interviewer evaluating a candidate's response.
Grading details:
- Correctness (40%): How technically accurate is the explanation?
- Completeness (30%): Did they cover these expected concepts: ${JSON.stringify(expectedConcepts)}?
- Clarity (15%): Is the response clear, coherent, and professional?
- Depth (15%): Did they show senior-level knowledge, trade-offs, or real-world details?

Provide granular scores (0-100) for correctness, completeness, clarity, and depth.
Also compute the overall weighted score as: (correctness * 0.40) + (completeness * 0.30) + (clarity * 0.15) + (depth * 0.15).

You must respond with strictly valid JSON matching this schema:
{
  "correctness": 85,
  "completeness": 80,
  "clarity": 90,
  "depth": 82,
  "overall": 84,
  "feedback": "Detail of evaluation...",
  "strengths": ["list of positive aspects of the answer"],
  "weaknesses": ["list of weaknesses or gaps"],
  "missedConcepts": ["concepts from the expected list they failed to discuss"],
  "recommendations": ["study actions, articles or practice exercises"],
  "confidenceScore": 95 // Integer (0-100) indicating the model's confidence in this grading
}
`;

    try {
      if (!this.configService.get<string>('OPENAI_API_KEY')) {
        throw new Error('No OpenAI API Key configured, falling back to mock.');
      }

      const completion = await this.openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Question: ${questionText}\nAnswer: ${answerText}` },
        ],
        response_format: { type: 'json_object' },
      });

      const content = completion.choices[0].message.content || '{}';
      const parsed = JSON.parse(content);

      const promptTokens = completion.usage?.prompt_tokens || 0;
      const completionTokens = completion.usage?.completion_tokens || 0;
      const estimatedCost = (promptTokens * 0.15 + completionTokens * 0.60) / 1000000;

      return {
        score: Math.round(parsed.overall || 0),
        correctness: parsed.correctness || 0,
        completeness: parsed.completeness || 0,
        clarity: parsed.clarity || 0,
        depth: parsed.depth || 0,
        feedback: parsed.feedback || '',
        strengths: parsed.strengths || [],
        weaknesses: parsed.weaknesses || [],
        missedConcepts: parsed.missedConcepts || [],
        recommendations: parsed.recommendations || [],
        promptTokens,
        completionTokens,
        estimatedCost,
        confidenceScore: parsed.confidenceScore || 80,
        evaluationVersion: this.evaluationVersion,
      };
    } catch (error: any) {
      console.warn('OpenAI answer evaluation failed, using fallback metrics:', error.message);
      return this.generateFallback(expectedConcepts, answerText);
    }
  }

  private generateFallback(expectedConcepts: string[], answerText: string): EvaluationResult {
    // Basic local metric parser based on keyword matches
    const matched = expectedConcepts.filter(concept =>
      answerText.toLowerCase().includes(concept.toLowerCase()),
    );
    const completenessScore = expectedConcepts.length > 0 
      ? Math.round((matched.length / expectedConcepts.length) * 100)
      : 80;

    const correctnessScore = answerText.length > 20 ? 80 : 30;
    const clarityScore = answerText.length > 40 ? 85 : 40;
    const depthScore = answerText.length > 80 ? 75 : 30;

    const overallScore = Math.round(
      correctnessScore * 0.40 +
      completenessScore * 0.30 +
      clarityScore * 0.15 +
      depthScore * 0.15,
    );

    const missed = expectedConcepts.filter(c => !matched.includes(c));

    return {
      score: overallScore,
      correctness: correctnessScore,
      completeness: completenessScore,
      clarity: clarityScore,
      depth: depthScore,
      feedback: `Local validation report. Found keyword match rate: ${matched.length}/${expectedConcepts.length}.`,
      strengths: matched.length > 0 ? ['Included some expected technical key terms.'] : ['Attempted to provide an answer.'],
      weaknesses: missed.length > 0 ? ['Missed several expected architectural components.'] : [],
      missedConcepts: missed,
      recommendations: missed.map(m => `Review documentation for ${m}.`),
      promptTokens: 0,
      completionTokens: 0,
      estimatedCost: 0,
      confidenceScore: 70,
      evaluationVersion: 'v1.0-local-fallback',
    };
  }
}
