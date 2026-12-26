import { z } from 'zod';

export const signupSchema = z
  .object({
    name: z
      .string({ required_error: 'Name is required' })
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(80, 'Name must be at most 80 characters'),
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .toLowerCase()
      .email('Please provide a valid email address')
      .max(254, 'Email must be at most 254 characters'),
    password: z
      .string({ required_error: 'Password is required' })
      .min(8, 'Password must be at least 8 characters')
      .max(128, 'Password must be at most 128 characters'),
  })
  .strip();

export const loginSchema = z
  .object({
    email: z
      .string({ required_error: 'Email is required' })
      .trim()
      .toLowerCase()
      .email('Please provide a valid email address')
      .max(254, 'Email must be at most 254 characters'),
    password: z
      .string({ required_error: 'Password is required' })
      .min(1, 'Password is required')
      .max(128, 'Password must be at most 128 characters'),
  })
  .strip();

export const matchIdSchema = z
  .string({ required_error: 'Match ID is required' })
  .trim()
  .min(1, 'Match ID is required')
  .max(64, 'Match ID must be at most 64 characters')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Match ID may only contain letters, numbers, underscores, and hyphens');

export const sinceQuerySchema = z
  .union([z.string(), z.number(), z.undefined()])
  .transform((val, ctx) => {
    if (val === undefined || val === '') return 0;

    const str = String(val).trim();
    if (!/^\d+$/.test(str)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'since must be a non-negative integer',
      });
      return z.NEVER;
    }

    const parsed = Number(str);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'since must be a safe non-negative integer',
      });
      return z.NEVER;
    }

    return parsed;
  });

export const chatMessageSchema = z
  .object({
    text: z
      .string({ required_error: 'text is required' })
      .min(1, 'Message cannot be empty')
      .max(500, 'Message must be at most 500 characters'),
  })
  .strip();

export const askQuestionSchema = z
  .object({
    question: z
      .string({ required_error: 'question is required' })
      .min(1, 'Question cannot be empty')
      .max(300, 'Question must be at most 300 characters'),
  })
  .strip();

export const predictionSchema = z
  .object({
    innings: z
      .number({ required_error: 'innings is required', invalid_type_error: 'innings must be an integer' })
      .int('innings must be an integer')
      .min(1, 'innings must be at least 1')
      .max(100000, 'innings is out of valid range'),
    over: z
      .number({ required_error: 'over is required', invalid_type_error: 'over must be an integer' })
      .int('over must be an integer')
      .min(1, 'over must be at least 1')
      .max(20, 'over must be between 1 and 20'),
    bucket: z.enum(['0-5', '6-10', '11+'], {
      errorMap: () => ({ message: 'bucket must be one of: 0-5, 6-10, 11+' }),
    }),
  })
  .strip();
