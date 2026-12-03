import { Controller, Get, Post, Patch, Param, Body, Res } from '@nestjs/common';
import type { Response } from 'express';
import { FeedbackService } from './feedback.service';

/**
 * Exposes endpoints for recording user feedback on model responses and exporting
 * curated `train.jsonl` fine-tuning datasets under `/api/feedback`.
 */
@Controller('api/feedback')
export class FeedbackController {
  constructor(private readonly feedbackService: FeedbackService) {}

  /** Lists all recorded feedback entries ordered newest first. */
  @Get()
  getAll() {
    return this.feedbackService.getAll();
  }

  /** Summarizes thumbs-down counts grouped by `skill_id`. */
  @Get('weak-skills')
  getWeakSkills() {
    return this.feedbackService.getWeakSkillsSummary();
  }

  /** Persists a new rating or corrected answer for an assistant message. */
  @Post()
  create(@Body() body: any) {
    return this.feedbackService.create(body);
  }

  /** Toggles whether a feedback entry is approved for fine-tuning export. */
  @Patch(':id/approve')
  toggleApproved(@Param('id') id: string) {
    const approved = this.feedbackService.toggleApproved(Number(id));
    return { id: Number(id), approvedForTraining: approved };
  }

  /** Toggles the sensitive-data flag to exclude private entries from export. */
  @Patch(':id/sensitive')
  toggleSensitive(@Param('id') id: string) {
    const sensitive = this.feedbackService.toggleSensitive(Number(id));
    return { id: Number(id), containsSensitive: sensitive };
  }

  /** Downloads all approved, non-sensitive feedback rows formatted as `train.jsonl`. */
  @Get('export')
  exportJsonl(@Res() res: Response) {
    const jsonl = this.feedbackService.exportJsonl();
    res.setHeader('Content-Type', 'application/jsonl');
    res.setHeader('Content-Disposition', 'attachment; filename="train.jsonl"');
    return res.send(jsonl);
  }
}
