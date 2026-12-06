import { Request, Response, NextFunction } from 'express';
import { ZodSchema } from 'zod';

export interface ValidationError {
  field: string;
  message: string;
}

export function validate(schema: ZodSchema, source: 'body' | 'query' | 'params' = 'body') {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const details: ValidationError[] = result.error.issues.map((e) => ({
        field: e.path.join('.'),
        message: e.message,
      }));
      res.status(422).json({
        error: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details,
      });
      return;
    }
    req[source] = result.data;
    next();
  };
}
