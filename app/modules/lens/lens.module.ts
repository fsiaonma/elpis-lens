import { Module } from '@nestjs/common';
import { BrowserToolsService } from './browser-tools.service';
import { LensController } from './lens.controller';
import { LensService } from './lens.service';

@Module({
  controllers: [LensController],
  providers: [BrowserToolsService, LensService],
  exports: [LensService],
})
export class LensModule {}
