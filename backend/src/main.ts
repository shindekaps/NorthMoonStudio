import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

/**
 * Bootstraps the NorthMoon Studio NestJS HTTP server with CORS enabled
 * for local development and tunneled browser access.
 */
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({
    origin: '*',
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
  });

  const port = process.env.PORT || 3001;
  await app.listen(port);
  console.log(`\n🚀 NorthMoon Studio NestJS Backend running on http://127.0.0.1:${port}\n`);
}

bootstrap();
