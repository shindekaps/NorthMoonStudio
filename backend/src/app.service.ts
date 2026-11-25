import { Injectable } from '@nestjs/common';

/**
 * Basic application service backing the root health-check endpoint.
 */
@Injectable()
export class AppService {
  /** Returns the default health-check message. */
  getHello(): string {
    return 'Hello World!';
  }
}
