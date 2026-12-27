import { Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';

/** One route per way of writing the address, so a join says which one was read. */
@Controller()
export class ItemsController {
  @Get('literal')
  literal(): string[] {
    return [];
  }

  @Get('constant')
  constant(): string[] {
    return [];
  }

  @Get('items/:id')
  item(@Param('id') id: string): string {
    return id;
  }

  @Get('built')
  built(): string[] {
    return [];
  }

  @Get('defaulted')
  defaulted(): string[] {
    return [];
  }

  @Get('users/:mail')
  user(@Param('mail') mail: string): string {
    return mail;
  }

  @Post('client')
  client(): string[] {
    return [];
  }

  @Put('module')
  module(): string[] {
    return [];
  }

  @Patch('screen')
  screen(): string[] {
    return [];
  }

  @Delete('console')
  console(): string[] {
    return [];
  }
}
