import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service';

/**
 * Root health-check controller for the NestJS backend.
 */
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  /** Returns a basic greeting to confirm the server is reachable. */
  @Get()
  getHello(): string {
    return this.appService.getHello();
  }
}
