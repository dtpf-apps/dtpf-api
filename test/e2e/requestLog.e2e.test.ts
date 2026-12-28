/** What the log keeps of a request. */

const { lines } = vi.hoisted(() => ({ lines: [] as string[] }));

vi.mock('../../src/services/logger', async () => {
  const { default: pino } = await import('pino');
  return { default: pino({ level: 'info' }, { write: (line: string) => void lines.push(line) }) };
});

import request from 'supertest';
import app from '../../src/app';

it('is its path, and nothing of what follows it', async () => {
  await request(app).get('/api/v1/nothing-here?email=ana%40example.com');

  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0]).req).toMatchObject({ method: 'GET', url: '/api/v1/nothing-here' });
  expect(lines[0]).not.toContain('example.com');
});
