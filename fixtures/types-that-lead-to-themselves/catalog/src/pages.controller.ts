import { Body, Controller, Get, Post } from '@nestjs/common';
import type { PageBody, PageLine, PageSettings, Section } from './shapes.js';

@Controller('pages')
export class PagesController {
  @Get('settings')
  settings(): PageSettings {
    return { id: 'a', settings: { sizes: [1, 2], theme: null } };
  }

  @Post('body')
  body(@Body() page: PageBody): number {
    return page.blocks.length;
  }

  @Get('line')
  line(): PageLine {
    return { id: 'a', first: { value: 'b', inside: { weight: 1, inside: null } } };
  }

  @Post('sections')
  sections(@Body() section: Section): Section {
    return section;
  }
}
