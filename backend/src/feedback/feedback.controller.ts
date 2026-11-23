import { Controller, Get, Post, Patch, Param, Body, Res } from '@nestjs/common';
import type { Response } from 'express';
import { FeedbackService } from './feedback.service';

@Controller('api/feedback')
export class FeedbackController {
  constructor(private readonly feedbackService: FeedbackService) {}

  @Get()
  getAll() {
    return this.feedbackService.getAll();
  }

  @Post()
  create(@Body() body: any) {
    return this.feedbackService.create(body);
  }

  @Patch(':id/approve')
  toggleApproved(@Param('id') id: string) {
    const approved = this.feedbackService.toggleApproved(Number(id));
    return { id: Number(id), approvedForTraining: approved };
  }

  @Patch(':id/sensitive')
  toggleSensitive(@Param('id') id: string) {
    const sensitive = this.feedbackService.toggleSensitive(Number(id));
    return { id: Number(id), containsSensitive: sensitive };
  }

  @Get('export')
  exportJsonl(@Res() res: Response) {
    const jsonl = this.feedbackService.exportJsonl();
    res.setHeader('Content-Type', 'application/jsonl');
    res.setHeader('Content-Disposition', 'attachment; filename="train.jsonl"');
    return res.send(jsonl);
  }
}
