/** POST /api/v1/client-errors over real HTTP: the browser's error reports. */

import request from 'supertest';
import app from '../../src/app';
import logger from '../../src/services/logger';
import { nextCaller } from '../helpers/mocks';

const ENDPOINT = '/api/v1/client-errors';

function report(overrides: Record<string, unknown> = {}) {
  return {
    message: 'TypeError: Cannot read properties of undefined',
    source: 'error-boundary',
    stack: 'TypeError: Cannot read properties of undefined\n    at render (app.js:42)',
    url: 'https://dtpf.es/projects',
    userAgent: 'Mozilla/5.0',
    timestamp: 1_760_000_000_000,
    ...overrides,
  };
}

function post(body: object, caller = nextCaller()) {
  return request(app).post(ENDPOINT).set('X-Forwarded-For', caller).send(body);
}

const logError = vi.spyOn(logger, 'error');
const logWarn = vi.spyOn(logger, 'warn');

beforeEach(() => {
  logError.mockClear();
  logWarn.mockClear();
});

describe('a valid report', () => {
  it('is logged with clipped fields and answered with an empty 204', async () => {
    const res = await post(report({ message: 'm'.repeat(600) }));

    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    expect(logError).toHaveBeenCalledTimes(1);
    const [fields, label] = logError.mock.calls[0] as unknown as [
      { clientError: { message: string } },
      string,
    ];
    expect(label).toBe('client error');
    expect(fields.clientError.message).toHaveLength(500);
  });

  it('needs only a message and a source', async () => {
    const res = await post({ message: 'boom', source: 'unhandled-rejection' });

    expect(res.status).toBe(204);
  });

  it('keeps the page it happened on and not what its address carried', async () => {
    await post(report({ url: 'https://dtpf.es/contact?email=ana@example.com#form' }));

    expect(logError.mock.calls[0][0]).toMatchObject({ clientError: { url: 'https://dtpf.es/contact' } });
  });
});

// Nothing broke, so it is no error of ours; its label is what error-watcher tells the owner about.
describe('a failure the site told somebody', () => {
  const shown = {
    message: 'Error sending. Please try again.',
    source: 'shown-failure',
    version: '0.8.9',
    failed: { method: 'POST', path: '/api/v1/contact-me', status: 503 },
  };

  it('is logged as a warning, with the version and the request that caused it', async () => {
    const res = await post(report(shown));

    expect(res.status).toBe(204);
    expect(logError).not.toHaveBeenCalled();
    expect(logWarn).toHaveBeenCalledExactlyOnceWith(
      { clientError: expect.objectContaining(shown) },
      'client error shown'
    );
  });

  it('keeps the request without what its address carried', async () => {
    const failed = { method: 'GET', path: '/api/v1/search?q=ana@example.com#x', status: 500 };
    await post(report({ ...shown, failed }));

    expect(logWarn.mock.calls[0][0]).toMatchObject({ clientError: { failed: { path: '/api/v1/search' } } });
  });

  it.each([
    ['whose request is not one', { failed: 'POST /contact-me' }],
    ['whose request has no status', { failed: { method: 'POST', path: '/x' } }],
  ])('is refused when it carries one %s', async (_label, overrides) => {
    expect((await post(report({ ...shown, ...overrides }))).status).toBe(400);
    expect(logWarn).not.toHaveBeenCalled();
  });
});

describe('a page whose code never arrived', () => {
  const askForThePicture = (version = '0.8.10', userAgent = 'Phone/1.0', caller = nextCaller()) =>
    request(app)
      .get(`${ENDPOINT}/not-started`)
      .query({ version })
      .set('User-Agent', userAgent)
      .set('X-Forwarded-For', caller);

  it('is known by the picture its message asks for', async () => {
    const answer = await askForThePicture();

    expect([answer.status, answer.text]).toEqual([204, '']);
    expect(answer.headers['cache-control'], 'kept by the browser, the second would never be heard').toBe(
      'no-store'
    );
    expect(logWarn).toHaveBeenCalledExactlyOnceWith(
      {
        clientError: {
          message: 'The page has not finished loading',
          source: 'shown-failure',
          userAgent: 'Phone/1.0',
          timestamp: expect.any(Number),
          version: '0.8.10',
        },
      },
      'client error shown'
    );
  });

  it('writes no version that is not one: the address is anybody’s to write', async () => {
    expect((await askForThePicture('ana@example.com')).status).toBe(204);
    expect(logWarn.mock.calls[0][0]).toMatchObject({ clientError: { version: undefined } });
  });

  it.each([
    ['Mozilla/5.0 (compatible; YandexImages/3.0; +http://yandex.com/bots)', 0],
    ['facebookexternalhit/1.1', 0],
    ['Mozilla/5.0 (Linux; Android 9; CUBOT X19) Chrome/80.0', 1],
  ])('is somebody reading, and not a robot collecting pictures: %s', async (name, lines) => {
    expect((await askForThePicture('0.8.10', name)).status).toBe(204);
    expect(logWarn).toHaveBeenCalledTimes(lines);
  });

  it('is told ten times a minute at most, and leaves its caller every report', async () => {
    const caller = nextCaller();
    for (let i = 0; i < 10; i++) await askForThePicture(undefined, undefined, caller);

    expect((await askForThePicture(undefined, undefined, caller)).status).toBe(429);
    expect(logWarn).toHaveBeenCalledTimes(10);
    expect((await post(report(), caller)).status).toBe(204);
  });
});

describe('an invalid report', () => {
  it.each([
    ['without a message', { message: undefined }],
    ['with an empty message', { message: '' }],
    ['with a message that is not a string', { message: 42 }],
    ['without a source', { source: undefined }],
    ['with a source the client never sends', { source: 'fetch-error' }],
    ['with a stack that is not a string', { stack: { frames: [] } }],
  ])('is refused %s, and never logged', async (_label, overrides) => {
    const res = await post(report(overrides));

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ status: 400, code: 'invalid_client_error' });
    expect(logError).not.toHaveBeenCalled();
  });

  it('is refused with 415 when it is not JSON', async () => {
    const res = await request(app).post(ENDPOINT).set('Content-Type', 'text/plain').send('boom');

    expect(res.status).toBe(415);
  });
});

describe('per-caller rate limit (10 a minute)', () => {
  it('refuses the eleventh report, valid or not, with Retry-After', async () => {
    const caller = nextCaller();
    for (let i = 0; i < 10; i++) {
      expect((await post(report({ message: `error ${i}` }), caller)).status).toBe(204);
    }

    const res = await post({ nonsense: true }, caller);

    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ code: 'rate_limited' });
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});
