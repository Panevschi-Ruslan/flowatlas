import { Module } from '@nestjs/common';
import { ArchiveController } from './archive/archive.controller.js';
import { ArchiveService } from './archive/archive.service.js';
import { BuildersService } from './archive/builders.service.js';

@Module({ controllers: [ArchiveController], providers: [ArchiveService, BuildersService] })
export class AppModule {}
