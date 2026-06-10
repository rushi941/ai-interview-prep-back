import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../../common/services/audit.service';
import { QuestionGeneratorService } from './question-generator.service';
import { AnswerEvaluatorService } from './answer-evaluator.service';
import { StartInterviewDto, AnswerSubmissionDto } from '../dto/interview.dto';
import { SessionStatus, AuditAction, InterviewSession, InterviewQuestion, InterviewFeedback, InterviewResponse, InterviewEvaluation } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { OpenAI } from 'openai';

@Injectable()
export class InterviewService {
  private openai: OpenAI;

  constructor(
    private prisma: PrismaService,
    private auditService: AuditService,
    private generator: QuestionGeneratorService,
    private evaluator: AnswerEvaluatorService,
    private configService: ConfigService,
  ) {
    const apiKey = this.configService.get<string>('OPENAI_API_KEY') || 'mock-key';
    this.openai = new OpenAI({ apiKey });
  }

  async getSessionsList(userId: string): Promise<any[]> {
    return this.prisma.interviewSession.findMany({
      where: { userId },
      include: {
        feedback: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async startSession(userId: string, dto: StartInterviewDto): Promise<any> {
    // Check if there is already an active session (not COMPLETED and not FAILED)
    const activeSession = await this.prisma.interviewSession.findFirst({
      where: {
        userId,
        status: {
          notIn: [SessionStatus.COMPLETED, SessionStatus.FAILED],
        },
      },
    });

    if (activeSession) {
      throw new ConflictException('You already have an active interview session in progress.');
    }

    // Resolve resumeAnalysisId if it is a Resume ID instead of a ResumeAnalysis ID
    let resolvedAnalysisId: string | null = null;
    if (dto.resumeAnalysisId) {
      const analysisExists = await this.prisma.resumeAnalysis.findUnique({
        where: { id: dto.resumeAnalysisId },
      });
      if (analysisExists) {
        resolvedAnalysisId = analysisExists.id;
      } else {
        const resume = await this.prisma.resume.findUnique({
          where: { id: dto.resumeAnalysisId },
          include: {
            analyses: {
              where: { status: 'COMPLETED' },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        });
        if (resume && resume.analyses.length > 0) {
          resolvedAnalysisId = resume.analyses[0].id;
        }
      }
    }

    // 1. Create session with status CREATED
    const session = await this.prisma.interviewSession.create({
      data: {
        userId,
        resumeAnalysisId: resolvedAnalysisId,
        jobDescription: resolvedAnalysisId 
          ? '' 
          : 'Standard technical interview based on Technology stack.',
        technology: dto.technology,
        difficulty: dto.difficulty,
        interviewType: dto.interviewType,
        maxQuestions: dto.questionsCount || 5,
        currentQuestionIndex: 0,
        status: SessionStatus.CREATED,
        promptVersion: this.generator.promptVersion,
      },
    });

    try {
      // 2. Generate first question
      const generated = await this.generator.generateQuestion(
        dto.technology,
        dto.difficulty,
        dto.interviewType,
        resolvedAnalysisId,
        [],
        [],
        1,
      );

      // 3. Save InterviewQuestion
      const question = await this.prisma.interviewQuestion.create({
        data: {
          sessionId: session.id,
          questionText: generated.question,
          expectedConcepts: generated.expectedConcepts,
          promptVersion: this.generator.promptVersion,
          questionType: generated.questionType,
          difficultyUsed: generated.difficultyUsed,
          rankingScore: generated.rankingScore,
          isFollowUp: generated.isFollowUp,
          rankingReason: generated.rankingReason,
        },
      });

      // 4. Update session to QUESTION_GENERATED and set currentQuestionIndex to 1
      const updatedSession = await this.prisma.interviewSession.update({
        where: { id: session.id },
        data: {
          status: SessionStatus.QUESTION_GENERATED,
          currentQuestionIndex: 1,
        },
      });

      await this.auditService.log(AuditAction.RESUME_ANALYSIS_REQUESTED, userId, {
        sessionId: session.id,
        action: 'interview_started',
      });

      return {
        session: updatedSession,
        currentQuestion: question,
      };
    } catch (e: any) {
      await this.prisma.interviewSession.update({
        where: { id: session.id },
        data: { status: SessionStatus.FAILED, errorMessage: e.message },
      });
      throw new BadRequestException('Failed to generate initial question: ' + e.message);
    }
  }

  async getSession(userId: string, sessionId: string): Promise<any> {
    const session = await this.prisma.interviewSession.findFirst({
      where: { id: sessionId, userId },
      include: {
        questions: {
          orderBy: { createdAt: 'asc' },
          include: {
            responses: true,
            evaluations: true,
          },
        },
        feedback: true,
      },
    });

    if (!session) {
      throw new NotFoundException('Interview session not found');
    }

    return session;
  }

  async submitAnswer(userId: string, sessionId: string, dto: AnswerSubmissionDto): Promise<any> {
    const session = await this.prisma.interviewSession.findFirst({
      where: { id: sessionId, userId },
    });

    if (!session) {
      throw new NotFoundException('Interview session not found');
    }

    if (session.status !== SessionStatus.QUESTION_GENERATED && session.status !== SessionStatus.IN_PROGRESS) {
      throw new BadRequestException('Answers can only be submitted for questions in active generation states.');
    }

    const question = await this.prisma.interviewQuestion.findUnique({
      where: { id: dto.questionId },
    });

    if (!question || question.sessionId !== sessionId) {
      throw new NotFoundException('Question not found or does not belong to this session');
    }

    // Check if question is already answered
    const existingResponse = await this.prisma.interviewResponse.findFirst({
      where: { questionId: dto.questionId },
    });
    if (existingResponse) {
      throw new ConflictException('This question has already been answered.');
    }

    // 1. Save response & update state to ANSWER_SUBMITTED
    const response = await this.prisma.interviewResponse.create({
      data: {
        sessionId,
        questionId: dto.questionId,
        answerText: dto.answer,
      },
    });

    await this.prisma.interviewSession.update({
      where: { id: sessionId },
      data: { status: SessionStatus.ANSWER_SUBMITTED },
    });

    try {
      // 2. Evaluate answer
      const evaluationResult = await this.evaluator.evaluateAnswer(
        question.questionText,
        question.expectedConcepts as string[],
        dto.answer,
      );

      // 3. Save evaluation & update state to EVALUATED
      const evaluation = await this.prisma.interviewEvaluation.create({
        data: {
          sessionId,
          questionId: dto.questionId,
          score: evaluationResult.score,
          correctness: evaluationResult.correctness,
          completeness: evaluationResult.completeness,
          clarity: evaluationResult.clarity,
          depth: evaluationResult.depth,
          feedback: evaluationResult.feedback,
          strengths: evaluationResult.strengths,
          weaknesses: evaluationResult.weaknesses,
          missedConcepts: evaluationResult.missedConcepts,
          recommendations: evaluationResult.recommendations,
          promptTokens: evaluationResult.promptTokens,
          completionTokens: evaluationResult.completionTokens,
          estimatedCost: evaluationResult.estimatedCost,
          evaluationVersion: evaluationResult.evaluationVersion,
          confidenceScore: evaluationResult.confidenceScore,
        },
      });

      const updatedSession = await this.prisma.interviewSession.update({
        where: { id: sessionId },
        data: { status: SessionStatus.EVALUATED },
      });

      return {
        session: updatedSession,
        response,
        evaluation,
      };
    } catch (e: any) {
      await this.prisma.interviewSession.update({
        where: { id: sessionId },
        data: { status: SessionStatus.FAILED, errorMessage: e.message },
      });
      throw new BadRequestException('Evaluation processing failed: ' + e.message);
    }
  }

  async getNextQuestion(userId: string, sessionId: string): Promise<any> {
    const session = await this.prisma.interviewSession.findFirst({
      where: { id: sessionId, userId },
      include: {
        questions: {
          include: {
            evaluations: true,
          },
        },
      },
    });

    if (!session) {
      throw new NotFoundException('Interview session not found');
    }

    if (session.status !== SessionStatus.EVALUATED) {
      throw new BadRequestException('Cannot request the next question until the current answer is evaluated.');
    }

    if (session.currentQuestionIndex >= session.maxQuestions) {
      throw new BadRequestException('You have reached the maximum number of questions for this session. Please call complete.');
    }

    // 1. Transition status to IN_PROGRESS
    await this.prisma.interviewSession.update({
      where: { id: sessionId },
      data: { status: SessionStatus.IN_PROGRESS },
    });

    try {
      // 2. Generate next question
      const pastQuestions = session.questions.map(q => ({
        questionText: q.questionText,
        expectedConcepts: (q.expectedConcepts as string[]) || [],
      }));

      const lastEvaluations = session.questions
        .map(q => {
          const ev = q.evaluations[0];
          return ev
            ? {
                score: ev.score,
                missedConcepts: (ev.missedConcepts as string[]) || [],
                weaknesses: (ev.weaknesses as string[]) || [],
              }
            : null;
        })
        .filter(Boolean) as any[];

      const generated = await this.generator.generateQuestion(
        session.technology,
        session.difficulty,
        session.interviewType,
        session.resumeAnalysisId,
        pastQuestions,
        lastEvaluations,
        session.currentQuestionIndex + 1,
      );

      // 3. Save InterviewQuestion
      const question = await this.prisma.interviewQuestion.create({
        data: {
          sessionId,
          questionText: generated.question,
          expectedConcepts: generated.expectedConcepts,
          promptVersion: this.generator.promptVersion,
          questionType: generated.questionType,
          difficultyUsed: generated.difficultyUsed,
          rankingScore: generated.rankingScore,
          isFollowUp: generated.isFollowUp,
          rankingReason: generated.rankingReason,
        },
      });

      // 4. Update status to QUESTION_GENERATED and increment index
      const updatedSession = await this.prisma.interviewSession.update({
        where: { id: sessionId },
        data: {
          status: SessionStatus.QUESTION_GENERATED,
          currentQuestionIndex: session.currentQuestionIndex + 1,
        },
      });

      return {
        session: updatedSession,
        currentQuestion: question,
      };
    } catch (e: any) {
      await this.prisma.interviewSession.update({
        where: { id: sessionId },
        data: { status: SessionStatus.FAILED, errorMessage: e.message },
      });
      throw new BadRequestException('Failed to generate next question: ' + e.message);
    }
  }

  async completeSession(userId: string, sessionId: string): Promise<any> {
    const session = await this.prisma.interviewSession.findFirst({
      where: { id: sessionId, userId },
      include: {
        questions: {
          include: {
            responses: true,
            evaluations: true,
          },
        },
      },
    });

    if (!session) {
      throw new NotFoundException('Interview session not found');
    }

    if (session.status === SessionStatus.COMPLETED) {
      throw new BadRequestException('Session is already completed.');
    }

    // Ensure at least one evaluation exists
    const evaluations = session.questions
      .map(q => q.evaluations[0])
      .filter(Boolean);

    if (evaluations.length === 0) {
      throw new BadRequestException('Cannot complete session without answering any questions.');
    }

    // Compute average overall score
    const totalScore = evaluations.reduce((sum, ev) => sum + ev.score, 0);
    const overallScore = Math.round(totalScore / evaluations.length);

    try {
      // Compile LLM feedback summary
      const feedback = await this.compileFeedbackReport(session, overallScore, evaluations);

      // Create InterviewFeedback
      const feedbackRecord = await this.prisma.interviewFeedback.create({
        data: {
          sessionId,
          overallScore,
          summary: feedback.summary,
          detailedBreakdown: feedback.detailedBreakdown,
          recommendations: feedback.recommendations,
        },
      });

      // Update session status to COMPLETED
      const updatedSession = await this.prisma.interviewSession.update({
        where: { id: sessionId },
        data: { status: SessionStatus.COMPLETED },
      });

      await this.auditService.log(AuditAction.RESUME_ANALYSIS_COMPLETED, userId, {
        sessionId,
        overallScore,
      });

      return {
        session: updatedSession,
        feedback: feedbackRecord,
      };
    } catch (e: any) {
      await this.prisma.interviewSession.update({
        where: { id: sessionId },
        data: { status: SessionStatus.FAILED, errorMessage: e.message },
      });
      throw new BadRequestException('Failed to compile session feedback: ' + e.message);
    }
  }

  private async compileFeedbackReport(session: any, overallScore: number, evaluations: InterviewEvaluation[]): Promise<any> {
    const history = session.questions.map((q: any) => ({
      question: q.questionText,
      answer: q.responses[0]?.answerText || 'No Answer',
      score: q.evaluations[0]?.score || 0,
      feedback: q.evaluations[0]?.feedback || '',
    }));

    const systemPrompt = `You are a senior engineering manager compiling a final interview feedback report.
Compile a unified scorecard for this candidate session:
Technology: ${session.technology}
Interview Type: ${session.interviewType}
Difficulty: ${session.difficulty}
Overall Average Score: ${overallScore}
Question History and Scores: ${JSON.stringify(history)}

Generate:
1. "summary": A multi-paragraph professional summary of performance.
2. "detailedBreakdown": Evaluated performance areas (like Technical Correctness, Completeness, Clarity, Depth) as an array of categories with score (0-100) and comment string.
3. "recommendations": Array of specific study recommendations.

You must respond with strictly valid JSON matching this schema:
{
  "summary": "Full review summary...",
  "detailedBreakdown": [
    { "category": "Technical correctness", "score": 85, "comment": "Detail..." }
  ],
  "recommendations": ["resource links, code review task, or doc lookup"]
}
`;

    try {
      if (!this.configService.get<string>('OPENAI_API_KEY')) {
        throw new Error('No OpenAI API Key configured, falling back to mock.');
      }

      const completion = await this.openai.chat.completions.create({
        model: 'gpt-4o-mini',
        messages: [{ role: 'system', content: systemPrompt }],
        response_format: { type: 'json_object' },
      });

      return JSON.parse(completion.choices[0].message.content || '{}');
    } catch (e) {
      console.warn('OpenAI feedback compilation failed, using fallback summary.');
      return {
        summary: `Candidate successfully completed the interview for ${session.technology} at a ${session.difficulty} level. Aggregate rating is ${overallScore}%.`,
        detailedBreakdown: [
          { category: 'Correctness', score: Math.round(evaluations.reduce((sum, ev) => sum + ev.correctness, 0) / evaluations.length), comment: 'Aggregated correctness score.' },
          { category: 'Completeness', score: Math.round(evaluations.reduce((sum, ev) => sum + ev.completeness, 0) / evaluations.length), comment: 'Aggregated completeness score.' },
          { category: 'Clarity', score: Math.round(evaluations.reduce((sum, ev) => sum + ev.clarity, 0) / evaluations.length), comment: 'Aggregated clarity score.' },
          { category: 'Depth', score: Math.round(evaluations.reduce((sum, ev) => sum + ev.depth, 0) / evaluations.length), comment: 'Aggregated depth score.' },
        ],
        recommendations: [
          `Continue studying advanced concepts in ${session.technology}.`,
          `Analyze individual question feedback items to solve specific gaps.`,
        ],
      };
    }
  }
}
