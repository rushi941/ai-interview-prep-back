import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { AnalysisService } from '../src/modules/analysis/analysis.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { AnalysisStatus, ResumeStatus, Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';

async function main() {
  console.log('=== Starting E2E Verification ===');
  const app = await NestFactory.createApplicationContext(AppModule);
  const prisma = app.get(PrismaService);
  const analysisService = app.get(AnalysisService);

  console.log('1. Database Connection & Seed Setup');
  // Find or create a test user
  const email = 'e2e-test-user@example.com';
  let user = await prisma.user.findUnique({ where: { email } });
  if (user) {
    // Clean up existing analyses/resumes for clean run
    console.log('Cleaning up existing data for test user...');
    await prisma.resumeAnalysis.deleteMany({
      where: { resume: { userId: user.id } }
    });
    await prisma.resume.deleteMany({
      where: { userId: user.id }
    });
    await prisma.userProfile.deleteMany({
      where: { userId: user.id }
    });
  } else {
    console.log('Creating new test user...');
    const passwordHash = await bcrypt.hash('TestPassword123!', 10);
    user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        role: Role.ADMIN,
        isEmailVerified: true,
      },
    });
  }

  // Create user profile
  const profile = await prisma.userProfile.create({
    data: {
      userId: user.id,
      firstName: 'E2E',
      lastName: 'Tester',
      bio: 'Automated test profile',
      profileCompletion: 0,
    },
  });

  console.log('2. Creating sample PDF and DOCX Resumes in Database');
  const pdfResume = await prisma.resume.create({
    data: {
      userId: user.id,
      fileName: 'e2e_resume_john.pdf',
      fileUrl: 'https://mock-s3-bucket.amazonaws.com/e2e_resume_john.pdf',
      fileSize: 1024,
      mimeType: 'application/pdf',
      fileHash: 'e2e-pdf-hash-12345',
      status: ResumeStatus.ACTIVE,
      uploadedFrom: 'WEB',
    },
  });
  console.log(`Created PDF Resume: ID=${pdfResume.id}, Name=${pdfResume.fileName}`);

  const docxResume = await prisma.resume.create({
    data: {
      userId: user.id,
      fileName: 'e2e_resume_jane.docx',
      fileUrl: 'https://mock-s3-bucket.amazonaws.com/e2e_resume_jane.docx',
      fileSize: 2048,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      fileHash: 'e2e-docx-hash-67890',
      status: ResumeStatus.ACTIVE,
      uploadedFrom: 'WEB',
    },
  });
  console.log(`Created DOCX Resume: ID=${docxResume.id}, Name=${docxResume.fileName}`);

  console.log('\n=== Testing Redis Lock & Duplicate Job Idempotency ===');
  // Trigger first analysis
  const job1 = await analysisService.triggerAnalysis(user.id, pdfResume.id, false);
  console.log(`Successfully enqueued Job 1 for PDF Resume. Status: ${job1.status}`);

  // Attempt triggering duplicate analysis immediately (should hit Redis lock or DB state check)
  try {
    console.log('Attempting to trigger a duplicate job immediately...');
    await analysisService.triggerAnalysis(user.id, pdfResume.id, false);
    console.error('ERROR: Duplicate analysis was triggered but should have been blocked!');
    process.exit(1);
  } catch (err: any) {
    console.log(`SUCCESS: Duplicate job blocked. Received expected exception: "${err.message}"`);
  }

  console.log('\n=== Testing BullMQ processing & DB Persistence for PDF Resume ===');
  // Poll until PDF Resume status is COMPLETED or FAILED
  let pdfAnalysisResult = null;
  for (let i = 0; i < 30; i++) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    const statusObj = await analysisService.getAnalysisStatus(user.id, pdfResume.id);
    console.log(`Polling PDF analysis status... Attempt ${i + 1}: Status = ${statusObj.status}`);
    if (statusObj.status === AnalysisStatus.COMPLETED || statusObj.status === AnalysisStatus.FAILED) {
      pdfAnalysisResult = await prisma.resumeAnalysis.findFirst({
        where: { resumeId: pdfResume.id },
        orderBy: { createdAt: 'desc' },
      });
      break;
    }
  }

  if (!pdfAnalysisResult || pdfAnalysisResult.status !== AnalysisStatus.COMPLETED) {
    console.error('ERROR: PDF analysis failed or timed out. Result:', pdfAnalysisResult);
    process.exit(1);
  }

  console.log('PDF Resume Analysis completed successfully!');
  console.log(`ATS Score: ${pdfAnalysisResult.atsScore}`);
  console.log('Scoring Details:', JSON.stringify(pdfAnalysisResult.scoringDetails, null, 2));
  console.log('Confidence Status:', pdfAnalysisResult.confidenceStatus);
  console.log('Confidence Score:', pdfAnalysisResult.confidenceScore);
  console.log('Estimated Cost:', pdfAnalysisResult.estimatedCost?.toString());
  console.log('Prompt Tokens:', pdfAnalysisResult.promptTokens);
  console.log('Completion Tokens:', pdfAnalysisResult.completionTokens);
  console.log('Parser Version:', pdfAnalysisResult.parserVersion);
  console.log('Raw text length:', pdfAnalysisResult.rawText?.length);

  console.log('\n=== Testing BullMQ processing & DB Persistence for DOCX Resume ===');
  // Trigger DOCX Resume analysis
  const docxJob = await analysisService.triggerAnalysis(user.id, docxResume.id, false);
  console.log(`Successfully enqueued job for DOCX Resume. Status: ${docxJob.status}`);

  // Poll until DOCX Resume status is COMPLETED or FAILED
  let docxAnalysisResult = null;
  for (let i = 0; i < 30; i++) {
    await new Promise(resolve => setTimeout(resolve, 1000));
    const statusObj = await analysisService.getAnalysisStatus(user.id, docxResume.id);
    console.log(`Polling DOCX analysis status... Attempt ${i + 1}: Status = ${statusObj.status}`);
    if (statusObj.status === AnalysisStatus.COMPLETED || statusObj.status === AnalysisStatus.FAILED) {
      docxAnalysisResult = await prisma.resumeAnalysis.findFirst({
        where: { resumeId: docxResume.id },
        orderBy: { createdAt: 'desc' },
      });
      break;
    }
  }

  if (!docxAnalysisResult || docxAnalysisResult.status !== AnalysisStatus.COMPLETED) {
    console.error('ERROR: DOCX analysis failed or timed out. Result:', docxAnalysisResult);
    process.exit(1);
  }

  console.log('DOCX Resume Analysis completed successfully!');
  console.log(`ATS Score: ${docxAnalysisResult.atsScore}`);
  console.log('Scoring Details:', JSON.stringify(docxAnalysisResult.scoringDetails, null, 2));

  console.log('\n=== Verifying User Profile Completion Sync ===');
  const updatedProfile = await prisma.userProfile.findUnique({ where: { id: profile.id } });
  console.log(`Original Profile Completion: 0%`);
  console.log(`Updated Profile Completion: ${updatedProfile?.profileCompletion}%`);

  console.log('\n=== Verifying Redis Lock is Released ===');
  // Lock should be released upon successful job run. Let's see if we can trigger another analysis (reanalyze)
  const reanalyzeJob = await analysisService.triggerAnalysis(user.id, pdfResume.id, true);
  console.log(`SUCCESS: Redis lock released. Able to trigger re-analysis successfully. Re-analysis Job status: ${reanalyzeJob.status}`);

  console.log('\n=== Testing Queue Monitoring Endpoint metrics ===');
  const metrics = await analysisService.getQueueMetrics();
  console.log('Queue Metrics:', JSON.stringify(metrics, null, 2));

  console.log('\n=== Clean Up ===');
  await app.close();
  console.log('E2E Verification completed successfully!');
}

main().catch(err => {
  console.error('E2E Verification failed with exception:', err);
  process.exit(1);
});
