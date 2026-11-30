import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { LogLevel, type LogLevels } from './dynamic-log-level.service.js';

/** setTimeout overflows past ~24.8 days and fires immediately; cap well below that. */
const MAX_TTL_SECONDS = 24 * 60 * 60;

export class SetLogLevelDto {
  @ApiProperty({
    description: 'Array of log levels to activate',
    enum: LogLevel,
    isArray: true,
  })
  @IsArray()
  @IsEnum(LogLevel, { each: true })
  logLevel!: LogLevels;

  @ApiPropertyOptional({
    description: 'Time to live in seconds before reverting to nextLogLevel',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_TTL_SECONDS)
  TTL?: number;

  @ApiPropertyOptional({
    description: 'Log level to revert to after TTL expires',
    enum: LogLevel,
    isArray: true,
  })
  @IsOptional()
  @IsArray()
  @IsEnum(LogLevel, { each: true })
  nextLogLevel?: LogLevels;
}
