import { Controller, Get, Post, Patch, Delete, Param, Body } from '@nestjs/common';
import { MemoryService } from './memory.service';

/**
 * Manages persistent assistant memory rules (user preferences) under `/api/memory`.
 */
@Controller('api/memory')
export class MemoryController {
  constructor(private readonly memoryService: MemoryService) {}

  /** Returns all saved memory rules ordered newest first. */
  @Get()
  getAll() {
    return this.memoryService.getAll();
  }

  /** Creates a new enabled memory rule. */
  @Post()
  create(@Body() body: { rule: string }) {
    return this.memoryService.create(body.rule);
  }

  /** Toggles whether a memory rule is injected into chat system prompts. */
  @Patch(':id/toggle')
  toggle(@Param('id') id: string) {
    const enabled = this.memoryService.toggle(id);
    return { id, enabled };
  }

  /** Permanently deletes a memory rule by ID. */
  @Delete(':id')
  delete(@Param('id') id: string) {
    this.memoryService.delete(id);
    return { success: true, id };
  }

  /** Returns remembered UI/design preferences (navigation style & palette). */
  @Get('preferences')
  getPreferences() {
    return {
      preferredNavigation: this.memoryService.getPreferredNavigation(),
      preferredPalette: this.memoryService.getPreferredPalette(),
    };
  }

  /** Persists a UI/design preference (`preferred_navigation` or `preferred_palette`). */
  @Post('preferences')
  setPreference(@Body() body: { key: string; value: string }) {
    this.memoryService.setUiPreference(body.key, body.value);
    return { ok: true, key: body.key, value: body.value };
  }
}
