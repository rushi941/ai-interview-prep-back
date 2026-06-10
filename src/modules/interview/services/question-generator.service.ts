import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../prisma/prisma.service';
import { OpenAI } from 'openai';
import { InterviewType, DifficultyLevel } from '@prisma/client';

export interface GeneratedQuestionResult {
  question: string;
  expectedConcepts: string[];
  questionType: string;
  difficultyUsed: DifficultyLevel;
  rankingScore: number;
  isFollowUp: boolean;
  rankingReason: string;
}

@Injectable()
export class QuestionGeneratorService {
  private openai: OpenAI;
  public readonly promptVersion = 'v2.0-adaptive';

  constructor(
    private configService: ConfigService,
    private prisma: PrismaService,
  ) {
    const apiKey = this.configService.get<string>('OPENAI_API_KEY') || 'mock-key';
    this.openai = new OpenAI({ apiKey });
  }

  calculateAdaptedDifficulty(
    baseDifficulty: DifficultyLevel,
    lastEvaluations: { score: number }[],
  ): DifficultyLevel {
    if (lastEvaluations.length === 0) return baseDifficulty;

    const count = Math.min(3, lastEvaluations.length);
    const last3 = lastEvaluations.slice(-count);
    const sum = last3.reduce((s, ev) => s + ev.score, 0);
    const avg = sum / count;

    const levels: DifficultyLevel[] = [
      DifficultyLevel.BEGINNER,
      DifficultyLevel.INTERMEDIATE,
      DifficultyLevel.ADVANCED,
      DifficultyLevel.EXPERT,
    ];
    let currentIndex = levels.indexOf(baseDifficulty);

    if (avg >= 85) {
      currentIndex = Math.min(currentIndex + 1, levels.length - 1);
    } else if (avg >= 70 && avg <= 84) {
      // Maintain same
    } else if (avg >= 50 && avg <= 69) {
      currentIndex = Math.max(currentIndex - 1, 0); // Slightly easier
    } else {
      currentIndex = Math.max(currentIndex - 2, 0); // Reduce difficulty
    }

    return levels[currentIndex];
  }

  async generateQuestion(
    technology: string,
    baseDifficulty: DifficultyLevel,
    type: InterviewType,
    resumeAnalysisId?: string | null,
    pastQuestions: { questionText: string; expectedConcepts: string[] }[] = [],
    lastEvaluations: { score: number; missedConcepts: string[]; weaknesses: string[] }[] = [],
    questionIndex = 1,
    pastQuestionTexts: { questionText: string }[] = pastQuestions,
  ): Promise<GeneratedQuestionResult> {
    const adaptedDifficulty = this.calculateAdaptedDifficulty(baseDifficulty, lastEvaluations);
    
    // Check if we meet follow-up criteria: last score < 70 OR missedConcepts.length > 0
    const lastEval = lastEvaluations.length > 0 ? lastEvaluations[lastEvaluations.length - 1] : null;
    const meetsFollowUp = lastEval && (lastEval.score < 70 || (lastEval.missedConcepts && lastEval.missedConcepts.length > 0));
    
    // Limit consecutive follow-ups (ensure previous question was not a follow-up)
    // We can infer if the last question was a follow-up based on its text, or just track it
    const lastQuestionText = pastQuestions.length > 0 ? pastQuestions[pastQuestions.length - 1].questionText : '';
    const lastWasFollowUp = lastQuestionText.toLowerCase().includes('follow-up') || lastQuestionText.toLowerCase().includes('previously mentioned');
    
    const isFollowUp = !!(meetsFollowUp && !lastWasFollowUp);
    
    // Determine Strategy Type
    let targetStrategy = 'CONCEPTUAL';
    if (isFollowUp) {
      targetStrategy = 'FOLLOW_UP';
    } else {
      const strategies = ['CONCEPTUAL', 'SCENARIO_BASED', 'BEST_PRACTICES', 'TROUBLESHOOTING', 'SYSTEM_DESIGN'];
      const index = (questionIndex - 1) % strategies.length;
      targetStrategy = strategies[index];
    }

    let resumeContext = 'No resume context available. General questions mode active.';
    let skillsList: string[] = [];
    if (resumeAnalysisId) {
      const analysis = await this.prisma.resumeAnalysis.findUnique({
        where: { id: resumeAnalysisId },
      });
      if (analysis) {
        skillsList = (analysis.skills as string[]) || [];
        const experience = JSON.stringify(analysis.experience || []);
        const projects = JSON.stringify(analysis.projects || []);
        resumeContext = `Candidate Resume Profile:\n- Skills: ${JSON.stringify(skillsList)}\n- Experience: ${experience}\n- Projects: ${projects}`;
      }
    }

    // Skill coverage: prioritize skills not covered in previous questions
    const coveredSkills = pastQuestions.flatMap(q => {
      const matched = skillsList.filter(s => q.questionText.toLowerCase().includes(s.toLowerCase()));
      return matched;
    });
    const uncoveredSkills = skillsList.filter(s => !coveredSkills.includes(s));

    let systemPrompt = '';
    switch (type) {
      case InterviewType.HR:
        systemPrompt = `You are an expert HR Recruiter conducting a Human Resources and cultural fit interview.
Technology Context: ${technology}
Target Difficulty: ${adaptedDifficulty}

Generate a standard HR recruiter question. This question must evaluate:
1. Candidate's soft skills, teamwork, communication, or conflict resolution.
2. Career goals, motivations, or work style.
3. Cultural fit and alignment with modern software development team dynamics.
Do NOT ask framework-specific technical syntax, coding puzzles, or system architecture questions.

Topic Relevance Weights:
- HR/Behavioral Relevance: 60%
- Technology Alignment (soft-skills in engineering): 30%
- Difficulty Level Appropriate: 10%

Session Context:
- Current Question Index: ${questionIndex}
- Past Questions (Do NOT repeat): ${JSON.stringify(pastQuestions.map(p => p.questionText))}
`;
        break;

      case InterviewType.BEHAVIORAL:
        systemPrompt = `You are an expert Behavioral Interviewer.
Technology Context: ${technology}
Target Difficulty: ${adaptedDifficulty}

Generate a behavioral question following the STAR framework (Situation, Task, Action, Result).
The question must ask the candidate to describe a past scenario (e.g. dealing with project delay, working with a difficult teammate, managing scope creep, handling ambiguity).
Do NOT ask direct coding, language syntax, or framework-specific questions.

Topic Relevance Weights:
- STAR Behavioral Relevance: 60%
- Engineering Context Alignment: 30%
- Difficulty Level Fit: 10%

Session Context:
- Current Question Index: ${questionIndex}
- Past Questions (Do NOT repeat): ${JSON.stringify(pastQuestions.map(p => p.questionText))}
`;
        break;

      case InterviewType.SYSTEM_DESIGN:
        systemPrompt = `You are a Principal Software Architect conducting a System Design and Architecture interview.
Technology Context: ${technology}
Target Difficulty: ${adaptedDifficulty}

Generate an architectural scenario design question. The question should ask how to design a scalable, high-performance, fault-tolerant system (e.g. database clustering, caching layer, microservices architecture, event-driven messaging, CDN setup, API authorization, rate limiting).
If candidate resume profile context is available, you MUST synthesize their skills and experience (e.g., Angular, NestJS, AWS, Prisma) directly into the architecture design challenge.

Topic Relevance Weights:
- Architecture/System Design: 50%
- Technology Stack Alignment: 30%
- Resume/Experience Match: 20%

Session Context:
- Current Question Index: ${questionIndex}
- Past Questions (Do NOT repeat): ${JSON.stringify(pastQuestions.map(p => p.questionText))}
`;
        break;

      case InterviewType.CODING:
        systemPrompt = `You are a technical Coding Interviewer.
Technology Context: ${technology}
Target Difficulty: ${adaptedDifficulty}

Generate a live coding question or algorithm puzzle. The question should require the candidate to explain an algorithmic solution, write a code snippet, optimize time/space complexity, or debug a code block.
Incorporate resume context if available.

Topic Relevance Weights:
- Coding/Algorithm Challenge: 50%
- Language/Technology Alignment: 30%
- Difficulty Appropriateness: 20%

Session Context:
- Current Question Index: ${questionIndex}
- Past Questions (Do NOT repeat): ${JSON.stringify(pastQuestions.map(p => p.questionText))}
`;
        break;

      case InterviewType.TECHNICAL:
      default:
        systemPrompt = `You are an expert technical interviewer conducting a deep-dive technical interview for ${technology} at the ${adaptedDifficulty} difficulty level.
Generate a technical question targeting framework internals, language features, library mechanics, reactivity models, state management, or design patterns.
You MUST synthesize the candidate's resume skills and experience directly with the target technology into a highly cohesive situational question (e.g., if their profile shows Angular, NestJS, AWS, and Prisma, ask how they would design role-based authorization in a NestJS + Angular enterprise SaaS platform instead of a generic internet question).

Topic Ranking Rules:
1. Resume Match: 40% (Select concepts/tools from candidate skills and experience)
2. Experience Match: 25% (Align with projects/roles in work history)
3. JD Match: 20% (Target core technology)
4. Skill Coverage: 10% (Prioritize these UNCOVERED skills: ${JSON.stringify(uncoveredSkills)})
5. Difficulty Fit: 5% (Target ${adaptedDifficulty})

Session Context:
- Current Question Index: ${questionIndex}
- Skills already covered in past questions: ${JSON.stringify(coveredSkills)}
- Past Questions (Do NOT repeat): ${JSON.stringify(pastQuestions.map(p => p.questionText))}
`;
        break;
    }

    if (isFollowUp && lastEval) {
      systemPrompt += `\n\nFOLLOW-UP SPECIAL RULES:
The candidate scored ${lastEval.score} on the last question. They missed these concepts: ${JSON.stringify(lastEval.missedConcepts)}.
Formulate a follow-up question referencing their previous answer to probe deeper on these specific gaps.
For HR/Behavioral interviews, probe their soft skills or STAR framework response details. For Technical/Architecture, drill into the technical mechanics they missed.`;
    }

    systemPrompt += `\n\nResume Context:\n${resumeContext}\n\nYou must return strictly valid JSON matching this schema:
{
  "question": "The formulated question text.",
  "expectedConcepts": ["concept 1", "concept 2"],
  "rankingScore": 85.0, // Float, calculated out of 100 representing topic relevance
  "rankingReason": "Debug explanation of the score based on the weights."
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
          { role: 'user', content: `Generate the next question matching strategy: ${targetStrategy}` },
        ],
        response_format: { type: 'json_object' },
      });

      const content = completion.choices[0].message.content || '{}';
      const parsed = JSON.parse(content);

      return {
        question: parsed.question,
        expectedConcepts: parsed.expectedConcepts || [],
        questionType: targetStrategy,
        difficultyUsed: adaptedDifficulty,
        rankingScore: parsed.rankingScore || 80.0,
        isFollowUp,
        rankingReason: parsed.rankingReason || 'LLM computed ranking relevance.',
      };
    } catch (error: any) {
      console.warn('OpenAI advanced question generation failed, using fallback:', error.message);
      return this.generateFallback(technology, adaptedDifficulty, type, targetStrategy, isFollowUp, pastQuestions);
    }
  }

  private generateFallback(
    technology: string,
    difficulty: DifficultyLevel,
    type: InterviewType,
    strategy: string,
    isFollowUp: boolean,
    pastQuestions: { questionText: string }[] = [],
  ): GeneratedQuestionResult {
    const diffLabel = difficulty.toLowerCase();

    // HR Recruiter static bank
    const hrBank = [
      { question: `Tell me about a time you had to work with a teammate whose style was very different from yours. How did you coordinate?`, concepts: ['Collaboration', 'Communication', 'Adaptability'] },
      { question: `What motivates you to work with ${technology}? Where do you see your career heading in the next 3 years?`, concepts: ['Motivation', 'Career Goals', 'Growth Mindset'] },
      { question: `Describe a situation where you had to manage multiple competing priorities with tight deadlines. How did you prioritize?`, concepts: ['Time Management', 'Prioritization', 'Under Pressure'] },
      { question: `How do you handle receiving critical constructive feedback on your work or code from a peer or manager?`, concepts: ['Feedback Reception', 'Professionalism', 'Self-improvement'] },
      { question: `Tell me about a time you went above and beyond your standard responsibilities to help a customer or project succeed.`, concepts: ['Ownership', 'Initiative', 'Customer Focus'] },
    ];

    // Behavioral STAR static bank
    const behavioralBank = [
      { question: `Describe a situation where you were faced with highly ambiguous project requirements. What steps did you take to clarify them?`, concepts: ['Ambiguity', 'Problem Solving', 'Requirements Gathering'] },
      { question: `Tell me about a major technical or project failure you experienced. How did you handle it and what was the outcome?`, concepts: ['Resilience', 'Post-Mortem', 'Lessons Learned'] },
      { question: `Give me an example of a time when you took the initiative to refactor legacy code or improve a slow development process.`, concepts: ['Initiative', 'Process Improvement', 'Quality'] },
      { question: `Describe a time you had to convince skeptical stakeholders or teammates of an architectural decision. How did you present your case?`, concepts: ['Persuasion', 'Stakeholder Management', 'Technical Advocacy'] },
    ];

    // System Design static bank
    const systemDesignBank = [
      { question: `How would you architect a secure role-based authorization system in a NestJS + Angular enterprise SaaS platform utilizing ${technology}?`, concepts: ['Role-Based Access Control', 'JWT', 'Guards', 'Security'] },
      { question: `Design a scalable real-time notification service supporting 100,000 concurrent connections. What messaging queues and transport protocols would you use?`, concepts: ['WebSockets', 'Redis Pub/Sub', 'Scale', 'System Architecture'] },
      { question: `How would you design a distributed caching layer using Redis for slow DB queries, handling cache invalidation and stampede gracefully?`, concepts: ['Caching', 'Cache Invalidation', 'Redis', 'Performance'] },
      { question: `Design a data migration strategy to transition a database schema with zero downtime for a high-traffic production system.`, concepts: ['Zero-Downtime', 'Data Migration', 'Schema Design', 'High Availability'] },
    ];

    // Coding static bank
    const codingBank = [
      { question: `Walk me through how you would implement a custom memoization decorator in ${technology} to cache function results and describe its time complexity.`, concepts: ['Memoization', 'Caching', 'Complexity Analysis'] },
      { question: `Explain how you would write a robust debounce and throttle utility from scratch in TypeScript, noting key edge cases.`, concepts: ['Debouncing', 'Throttling', 'Asynchronous Operations'] },
      { question: `How would you implement a cycle detection algorithm in a dependency graph and output the topological sort of tasks?`, concepts: ['Topological Sort', 'Cycle Detection', 'Graph Algorithms'] },
      { question: `Explain the process of optimizing a slow JSON parser that crashes on circular references. How would you write a serializer that handles cycle references?`, concepts: ['Serialization', 'Circular References', 'Memory Efficiency'] },
    ];

    // Technical static bank
    const technicalBank: Record<string, { question: string; concepts: string[] }[]> = {
      CONCEPTUAL: [
        { question: `Explain the core architecture of ${technology} and how its main building blocks interact.`, concepts: ['Architecture', 'Components', 'Design Patterns'] },
        { question: `What are the fundamental principles behind ${technology}'s reactivity and change detection model?`, concepts: ['Reactivity', 'Change Detection', 'Data Flow'] },
        { question: `How does ${technology} handle dependency injection at a ${diffLabel} level?`, concepts: ['DI', 'IoC', 'Providers'] },
      ],
      SCENARIO_BASED: [
        { question: `You are building a large-scale ${technology} app with 50+ views. How do you structure state management?`, concepts: ['State Management', 'Scalability', 'Architecture'] },
        { question: `Your ${technology} application has a 4-second initial load time. Walk me through your optimization steps.`, concepts: ['Performance', 'Lazy Loading', 'Bundle Optimization'] },
      ],
      BEST_PRACTICES: [
        { question: `What are the most important ${technology} coding standards and patterns you enforce in your team?`, concepts: ['Coding Standards', 'Clean Code', 'Team Conventions'] },
        { question: `Describe the security best practices you apply when building ${technology} applications.`, concepts: ['Security', 'XSS Prevention', 'Input Validation'] },
      ],
      TROUBLESHOOTING: [
        { question: `A ${technology} API call returns 401 in production but works locally. How do you debug this?`, concepts: ['Authentication', 'CORS', 'Token Expiry'] },
        { question: `Your ${technology} build succeeds but the app crashes silently at runtime. What is your debugging approach?`, concepts: ['Runtime Errors', 'Error Boundaries', 'Logging'] },
      ],
      SYSTEM_DESIGN: [
        { question: `Design a scalable multi-tenant authentication system using ${technology} supporting OAuth and JWT.`, concepts: ['OAuth', 'JWT', 'Multi-Tenancy', 'Security'] },
        { question: `Design a ${technology} micro-frontend architecture where 5 teams deploy independently.`, concepts: ['Micro-frontends', 'Module Federation', 'Team Autonomy'] },
      ],
      FOLLOW_UP: [
        { question: `Can you walk through a concrete real-world example where you applied what you just described in ${technology}?`, concepts: ['Practical Application', 'Experience', 'Examples'] },
        { question: `How would your ${technology} solution change if you needed to scale it to 10x the expected load?`, concepts: ['Scalability', 'Performance Engineering', 'Infrastructure'] },
      ],
    };

    // Routing fallback banks based on type
    let candidates: { question: string; concepts: string[] }[] = [];
    if (type === InterviewType.HR) {
      candidates = hrBank;
    } else if (type === InterviewType.BEHAVIORAL) {
      candidates = behavioralBank;
    } else if (type === InterviewType.SYSTEM_DESIGN) {
      candidates = systemDesignBank;
    } else if (type === InterviewType.CODING) {
      candidates = codingBank;
    } else {
      const strategyKey = strategy in technicalBank ? strategy : 'CONCEPTUAL';
      candidates = technicalBank[strategyKey];
    }

    const pastTexts = pastQuestions.map(q => q.questionText.toLowerCase());
    const unused = candidates.filter(c => !pastTexts.includes(c.question.toLowerCase()));
    const selected = unused.length > 0 ? unused[0] : candidates[Math.floor(Math.random() * candidates.length)];

    return {
      question: selected.question,
      expectedConcepts: selected.concepts,
      questionType: strategy,
      difficultyUsed: difficulty,
      rankingScore: 75.0,
      isFollowUp,
      rankingReason: 'Static fallback used — configure OPENAI_API_KEY for AI-generated questions.',
    };
  }
}
