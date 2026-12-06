import pino from 'pino';
import { config } from './index';

export const logger = pino({
  name: config.appName,
  level: config.isProduction ? 'info' : 'debug',
  transport: config.isProduction
    ? undefined
    : {
        target: 'pino-pretty',
        options: { colorize: true },
      },
});
