import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { InterviewService } from '../src/modules/interview/services/interview.service';
import { AnalysisService } from '../src/modules/analysis/analysis.service';
import { InterviewType, DifficultyLevel, ResumeStatus, SessionStatus, AnalysisStatus, Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';

async function main() {
  console.log('=== Starting E2E Candidate Journey & Interview Flow ===');
  
  const app = await NestFactory.createApplicationContext(AppModule);
  const prisma = app.get(PrismaService);
  const analysisService = app.get(AnalysisService);
  const interviewService = app.get(InterviewService);

  const email = 'e2e-journey-user@example.com';
  console.log(`1. Database Setup for User: ${email}`);

  let user = await prisma.user.findUnique({ where: { email } });
  if (user) {
    console.log('Cleaning up existing data for test user...');
    await prisma.interviewSession.deleteMany({ where: { userId: user.id } });
    await prisma.resumeAnalysis.deleteMany({ where: { resume: { userId: user.id } } });
    await prisma.resume.deleteMany({ where: { userId: user.id } });
    await prisma.userProfile.deleteMany({ where: { userId: user.id } });
  } else {
    console.log('Creating new test user...');
    const passwordHash = await bcrypt.hash('JourneyPass123!', 10);
    user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        role: Role.CANDIDATE,
        isEmailVerified: true,
      },
    });
  }

  // Create user profile
  await prisma.userProfile.create({
    data: {
      userId: user.id,
      firstName: 'Journey',
      lastName: 'Candidate',
      profileCompletion: 0,
    },
  });

  console.log('2. Uploading Candidate Resume');
  const resume = await prisma.resume.create({
    data: {
      userId: user.id,
      fileName: 'e2e_journey_resume.pdf',
      fileUrl: 'https://mock-s3-bucket.amazonaws.com/e2e_journey_resume.pdf',
      fileSize: 1024,
      mimeType: 'application/pdf',
      fileHash: 'e2e-journey-pdf-hash',
      status: ResumeStatus.ACTIVE,
      uploadedFrom: 'WEB',
    },
  });
  console.log(`Uploaded Resume ID: ${resume.id}`);

  console.log('3. Triggering Resume Analysis');
  await analysisService.triggerAnalysis(user.id, resume.id, false);

  let analysisResult = null;
  for (let i = 0; i < 30; i++) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    const statusObj = await analysisService.getAnalysisStatus(user.id, resume.id);
    console.log(`Polling Analysis Status... Attempt ${i + 1}: ${statusObj.status}`);
    if (statusObj.status === AnalysisStatus.COMPLETED) {
      analysisResult = await prisma.resumeAnalysis.findFirst({
        where: { resumeId: resume.id },
      });
      break;
    }
  }

  if (!analysisResult) {
    console.error('Resume analysis failed to complete.');
    process.exit(1);
  }
  console.log(`Resume Analysis completed. Identified Skills: ${JSON.stringify(analysisResult.skills)}`);

  console.log('4. Starting AI Mock Interview Session');
  const startResult = await interviewService.startSession(user.id, {
    resumeAnalysisId: analysisResult.id,
    technology: 'Angular',
    difficulty: DifficultyLevel.ADVANCED,
    interviewType: InterviewType.TECHNICAL,
    questionsCount: 3,
  });

  const sessionId = startResult.session.id;
  let currentQuestion = startResult.currentQuestion;
  console.log(`Interview Started. Session ID: ${sessionId}`);
  console.log(`State: ${startResult.session.status}, Question Index: ${startResult.session.currentQuestionIndex}/${startResult.session.maxQuestions}`);
  console.log(`[Q1]: ${currentQuestion.questionText}`);

  console.log('5. Submitting Answer 1');
  const answer1Res = await interviewService.submitAnswer(user.id, sessionId, {
    questionId: currentQuestion.id,
    answer: 'Angular Signals are a new reactive primitive that tracks reactive dependencies automatically. It is more performant than RxJS for view-level reactivity because it doesn\'t trigger global change detection.',
  });
  console.log(`[A1 Evaluation Score]: ${answer1Res.evaluation.score}/100`);
  console.log(`[A1 Evaluation Feedback]: ${answer1Res.evaluation.feedback}`);

  console.log('6. Requesting Question 2');
  const nextQ2Res = await interviewService.getNextQuestion(user.id, sessionId);
  currentQuestion = nextQ2Res.currentQuestion;
  console.log(`State: ${nextQ2Res.session.status}, Question Index: ${nextQ2Res.session.currentQuestionIndex}`);
  console.log(`[Q2]: ${currentQuestion.questionText}`);

  console.log('7. Submitting Answer 2');
  const answer2Res = await interviewService.submitAnswer(user.id, sessionId, {
    questionId: currentQuestion.id,
    answer: 'NestJS Guards implement the CanActivate interface. They execute before resolvers or route handlers to authenticate requests or check user permissions, returning true or false.',
  });
  console.log(`[A2 Evaluation Score]: ${answer2Res.evaluation.score}/100`);

  console.log('8. Requesting Question 3');
  const nextQ3Res = await interviewService.getNextQuestion(user.id, sessionId);
  currentQuestion = nextQ3Res.currentQuestion;
  console.log(`State: ${nextQ3Res.session.status}, Question Index: ${nextQ3Res.session.currentQuestionIndex}`);
  console.log(`[Q3]: ${currentQuestion.questionText}`);

  console.log('9. Submitting Answer 3');
  const answer3Res = await interviewService.submitAnswer(user.id, sessionId, {
    questionId: currentQuestion.id,
    answer: 'Dependency Injection in Angular resolves instances hierarchically. Services decorated with @Injectable can be registered in root, in custom modules, or directly in component providers to control instantiation scope.',
  });
  console.log(`[A3 Evaluation Score]: ${answer3Res.evaluation.score}/100`);

  console.log('10. Completing Interview Session & Generating Feedback Summary');
  const completeRes = await interviewService.completeSession(user.id, sessionId);
  const feedback = completeRes.feedback;

  console.log('\n=== E2E INTERVIEW RESULT SCORECARD ===');
  console.log(`Session Status: ${completeRes.session.status}`);
  console.log(`Overall Rating: ${feedback.overallScore}%`);
  console.log(`Summary Review:\n${feedback.summary}`);
  console.log(`Granular Breakdown:\n${JSON.stringify(feedback.detailedBreakdown, null, 2)}`);
  console.log(`Roadmap Recommendations:\n${JSON.stringify(feedback.recommendations, null, 2)}`);

  await app.close();
  console.log('\n=== E2E Verification Complete ===');
}

main().catch(err => {
  console.error('Journey E2E execution crash:', err);
  process.exit(1);
});
