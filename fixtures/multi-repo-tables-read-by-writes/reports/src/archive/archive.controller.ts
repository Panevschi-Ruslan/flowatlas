import { Controller, Delete, Get, Post, Put } from '@nestjs/common';
import { ArchiveService } from './archive.service.js';
import { BuildersService } from './builders.service.js';

@Controller('archive')
export class ArchiveController {
  constructor(
    private readonly archive: ArchiveService,
    private readonly builders: BuildersService,
  ) {}

  @Get()
  waiting(): Promise<unknown> {
    return this.archive.waiting();
  }

  @Post()
  fill(): Promise<unknown> {
    return this.archive.fill();
  }

  @Post('each')
  fillEach(): Promise<void> {
    return this.archive.fillEach(['1', '2']);
  }

  @Put()
  refresh(): Promise<unknown> {
    return this.archive.refresh();
  }

  @Delete()
  clear(): Promise<unknown> {
    return this.archive.clear();
  }

  @Post('built')
  built(): Promise<unknown> {
    return this.builders.fillWithKnex();
  }
}
