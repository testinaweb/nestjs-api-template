import {
  Body,
  Controller,
  Get,
  Inject,
  Logger,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '#src/auth/jwt-auth.guard.js';
import { DynamicLogLevel } from './dynamic-log-level.service.js';
import type { LogLevels } from './dynamic-log-level.service.js';
import { SetLogLevelDto } from './log-level.dto.js';

/**
 * Runtime log-level switch. Operational, so it sits behind JwtAuthGuard like any
 * other mutation — fails closed (401) when AUTH_CONFIG isn't set.
 */
@ApiTags('logging-management')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('log-level')
export class LogLevelController {
  private readonly logger = new Logger(LogLevelController.name);

  constructor(
    @Inject(DynamicLogLevel) private dynamicLogLevel: DynamicLogLevel,
  ) {}

  @Get()
  getLogLevel(): LogLevels {
    this.logger.debug('Getting log level');
    return this.dynamicLogLevel.getLogLevel();
  }

  @Post()
  setLogLevel(@Body() body: SetLogLevelDto): void {
    if (body.TTL) {
      this.logger.debug(`Setting TTL: ${body.TTL} seconds`);
      const nextLogLevel =
        body.nextLogLevel ?? this.dynamicLogLevel.getLogLevel();
      setTimeout(() => {
        this.logger.debug(
          `TTL expired, Setting log level: ${JSON.stringify(nextLogLevel)}`,
        );
        this.dynamicLogLevel.setLogLevelGlobally(nextLogLevel);
      }, body.TTL * 1000);
    }
    this.logger.debug(`Setting log level: ${JSON.stringify(body.logLevel)}`);
    this.dynamicLogLevel.setLogLevelGlobally(body.logLevel);
  }
}
