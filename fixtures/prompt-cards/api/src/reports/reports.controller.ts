import { Controller, Get, Param, Post } from '@nestjs/common';

/** Routes no repository calls: what `dead({service})` lists, four so a card too small for them all cuts them (P418). */
@Controller('reports')
export class ReportsController {
  @Get('daily')
  daily(): string[] {
    return [];
  }

  @Get('weekly')
  weekly(): string[] {
    return [];
  }

  @Get(':reportId')
  one(@Param('reportId') reportId: string): string {
    return reportId;
  }

  @Post(':reportId/export')
  exportOne(@Param('reportId') reportId: string): string {
    return reportId;
  }
}
