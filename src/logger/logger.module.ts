import { Module } from '@nestjs/common';
import { AuthModule } from '#src/auth/auth.module.js';
import { CustomLogger } from './custom-logger.service.js';
import { DynamicLogLevel } from './dynamic-log-level.service.js';
import { LogLevelController } from './log-level.controller.js';

@Module({
  imports: [AuthModule],
  providers: [CustomLogger, DynamicLogLevel],
  exports: [CustomLogger, DynamicLogLevel],
  controllers: [LogLevelController],
})
export class LoggerModule {}
