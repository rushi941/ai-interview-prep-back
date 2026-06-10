import { IsString, IsNotEmpty, IsInt, Min, Max } from 'class-validator';

export class RequestResumeUploadDto {
  @IsString()
  @IsNotEmpty()
  filename!: string;

  @IsString()
  @IsNotEmpty()
  fileType!: string;

  @IsInt()
  @Min(1)
  @Max(5 * 1024 * 1024) // 5 MB max
  fileSize!: number;
}

export class ConfirmResumeUploadDto {
  @IsString()
  @IsNotEmpty()
  fileKey!: string;

  @IsString()
  @IsNotEmpty()
  fileName!: string;

  @IsInt()
  @Min(1)
  @Max(5 * 1024 * 1024)
  fileSize!: number;

  @IsString()
  @IsNotEmpty()
  mimeType!: string;

  @IsString()
  @IsNotEmpty()
  fileHash!: string;
}
