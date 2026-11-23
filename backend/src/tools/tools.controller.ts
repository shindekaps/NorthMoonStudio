import { Controller, Post, Body } from '@nestjs/common';
import { ToolsService } from './tools.service';

@Controller('api/tools')
export class ToolsController {
  constructor(private readonly toolsService: ToolsService) {}

  @Post('execute')
  execute(@Body() body: { toolName: string; args: any }) {
    return this.toolsService.execute(body.toolName, body.args);
  }
}
