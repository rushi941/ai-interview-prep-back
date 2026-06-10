import { IsString, IsNotEmpty, IsOptional, IsInt, Min, Max, IsArray, IsDateString } from 'class-validator';

export class UpdateProfileDto {
  @IsString()
  @IsOptional()
  firstName?: string;

  @IsString()
  @IsOptional()
  lastName?: string;

  @IsString()
  @IsOptional()
  bio?: string;

  @IsString()
  @IsOptional()
  headline?: string;

  @IsString()
  @IsOptional()
  currentPosition?: string;

  @IsInt()
  @Min(0)
  @Max(80)
  @IsOptional()
  yearsOfExperience?: number;

  @IsString()
  @IsOptional()
  themePreference?: string;
}

export class AddSkillDto {
  @IsString()
  @IsNotEmpty()
  name!: string;
}

export class AddExperienceDto {
  @IsString()
  @IsNotEmpty()
  company!: string;

  @IsString()
  @IsNotEmpty()
  role!: string;

  @IsDateString()
  @IsNotEmpty()
  startDate!: string;

  @IsDateString()
  @IsOptional()
  endDate?: string;

  @IsString()
  @IsOptional()
  description?: string;
}

export class AddEducationDto {
  @IsString()
  @IsNotEmpty()
  institution!: string;

  @IsString()
  @IsNotEmpty()
  degree!: string;

  @IsString()
  @IsOptional()
  fieldOfStudy?: string;

  @IsDateString()
  @IsNotEmpty()
  startDate!: string;

  @IsDateString()
  @IsOptional()
  endDate?: string;
}

export class RequestAvatarDto {
  @IsString()
  @IsNotEmpty()
  filename!: string;

  @IsString()
  @IsNotEmpty()
  fileType!: string;
}

export class ConfirmAvatarDto {
  @IsString()
  @IsNotEmpty()
  avatarUrl!: string;
}
