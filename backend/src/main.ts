import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { json, urlencoded } from 'express';

/**
 * Bootstraps the NorthMoon Studio NestJS HTTP server with CORS enabled
 * for local development and tunneled browser access.
 */
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // Raise payload limit to 50 MB so chat requests can carry base64 PDFs/images
  app.use(json({ limit: '50mb' }));
  app.use(urlencoded({ extended: true, limit: '50mb' }));
  app.enableCors({
    origin: '*',
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
  });

  const port = process.env.PORT || 3001;
  await app.listen(port);
  console.log(`\n🚀 NorthMoon Studio NestJS Backend running on http://127.0.0.1:${port}\n`);
}

bootstrap();
