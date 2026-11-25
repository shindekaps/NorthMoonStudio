import { Module, Global } from '@nestjs/common';
import { DatabaseService } from './database.service';

/**
 * Global module providing the SQLite `DatabaseService` across all feature modules.
 */
@Global()
@Module({
  providers: [DatabaseService],
  exports: [DatabaseService],
})
export class DatabaseModule {}
