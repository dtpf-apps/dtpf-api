import { z } from 'zod';

export const CLIENT_ERROR_SOURCES = [
  'error-boundary',
  'unhandled-error',
  'unhandled-rejection',
  // A failure the site told somebody on screen: nothing broke, and it is what they would write to complain.
  'shown-failure',
] as const;

// Clipped rather than rejected: a report is diagnostics, and a long stack is still worth its head.
const clipped = (max: number) => z.string().transform((value) => value.slice(0, max));

/** An address without its query or fragment, where a visitor's own data travels. */
const page = z.string().transform((value) => value.split(/[?#]/, 1)[0].slice(0, 500));

export const clientErrorSchema = z.object({
  message: z.string().min(1).pipe(clipped(500)),
  source: z.enum(CLIENT_ERROR_SOURCES),
  stack: clipped(2000).optional(),
  url: page.optional(),
  userAgent: clipped(200).optional(),
  timestamp: z.number().optional(),
  version: clipped(40).optional(),
  /** The request behind a shown failure; status 0 when there was no answer. */
  failed: z.object({ method: clipped(10), path: page, status: z.number() }).optional(),
});
