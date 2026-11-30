import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/**
 * `?page=2&pageSize=20` for any list endpoint. Use it as `@Query() query:
 * PaginationQueryDto` (or extend it to add filters), then build the response with
 * `toPage()`. Query strings arrive as strings — `@Type(() => Number)` converts them.
 */
export class PaginationQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_PAGE_SIZE,
    default: DEFAULT_PAGE_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  pageSize: number = DEFAULT_PAGE_SIZE;

  /** Rows to skip — pass to TypeORM `skip`. */
  get skip(): number {
    return (this.page - 1) * this.pageSize;
  }

  /** Rows to read — pass to TypeORM `take`. */
  get take(): number {
    return this.pageSize;
  }
}
