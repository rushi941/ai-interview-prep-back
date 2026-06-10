import { IsString, IsEnum, IsOptional, IsUUID, IsInt, Min, Max, Length } from 'class-validator';
import { InterviewType, DifficultyLevel } from '@prisma/client';

export class StartInterviewDto {
  @IsOptional()
  @IsUUID()
  resumeAnalysisId?: string;

  @IsEnum(InterviewType)
  interviewType!: InterviewType;

  @IsEnum(DifficultyLevel)
  difficulty!: DifficultyLevel;

  @IsString()
  @Length(2, 50)
  technology!: string;

  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(10)
  questionsCount?: number;
}

export class AnswerSubmissionDto {
  @IsUUID()
  questionId!: string;

  @IsString()
  @Length(10, 2000)
  answer!: string;
}
