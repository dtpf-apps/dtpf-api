import type { Request, Response } from 'express';
import { clientErrorSchema } from '../schemas/clientError.schema';
import logger from '../services/logger';
import { sendError } from '../utils/apiError';
import { consume, createRateLimiter } from '../utils/rateLimit';

const ipLimiter = createRateLimiter(10, 60 * 1000);

export function reportClientError(req: Request, res: Response) {
  // Limited before validation: a flood of malformed reports is still a flood.
  const limitedForMs = consume(ipLimiter, req.ip ?? 'unknown');
  if (limitedForMs > 0) return sendError(res, 429, 'rate_limited', { retryAfterMs: limitedForMs });

  const parsed = clientErrorSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, 'invalid_client_error');

  // Both labels are a contract with error-watcher, which reads them from the logs and tells the owner.
  if (parsed.data.source === 'shown-failure') {
    logger.warn({ clientError: parsed.data }, 'client error shown');
  } else {
    logger.error({ clientError: parsed.data }, 'client error');
  }
  return res.status(204).end();
}

// Of its own: pages that never drew must not leave their address with no reports to send.
const notStartedLimiter = createRateLimiter(10, 60 * 1000);

/**
 * The message of dtpf-web's `index.html` is on somebody's screen: our code did not arrive, or broke before
 * drawing. No code of ours runs there, so the message asks for this as if it were a picture.
 *
 * A robot that collects the pictures of a page reads nothing, and is known by the name it gives.
 */
export function reportNotStarted(req: Request, res: Response) {
  const limitedForMs = consume(notStartedLimiter, req.ip ?? 'unknown');
  if (limitedForMs > 0) return sendError(res, 429, 'rate_limited', { retryAfterMs: limitedForMs });

  const { version } = req.query;
  const userAgent = req.get('user-agent')?.slice(0, 200);
  // Cubot makes phones.
  if (!/(?<!cu)bots?\b|crawl|spider|slurp|externalhit|googleother/i.test(userAgent ?? '')) {
    const clientError = {
      message: 'The page has not finished loading',
      source: 'shown-failure',
      userAgent,
      timestamp: Date.now(),
      version: typeof version === 'string' && /^\d{1,6}(\.\d{1,6}){2}$/.test(version) ? version : undefined,
    };
    logger.warn({ clientError }, 'client error shown');
  }
  return res.set('Cache-Control', 'no-store').status(204).end();
}
