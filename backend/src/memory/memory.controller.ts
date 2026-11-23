import { Controller, Get, Post, Patch, Delete, Param, Body } from '@nestjs/common';
import { MemoryService } from './memory.service';

@Controller('api/memory')
export class MemoryController {
  constructor(private readonly memoryService: MemoryService) {}

  @Get()
  getAll() {
    return this.memoryService.getAll();
  }

  @Post()
  create(@Body() body: { rule: string }) {
    return this.memoryService.create(body.rule);
  }

  @Patch(':id/toggle')
  toggle(@Param('id') id: string) {
    const enabled = this.memoryService.toggle(id);
    return { id, enabled };
  }

  @Delete(':id')
  delete(@Param('id') id: string) {
    this.memoryService.delete(id);
    return { success: true, id };
  }
}
