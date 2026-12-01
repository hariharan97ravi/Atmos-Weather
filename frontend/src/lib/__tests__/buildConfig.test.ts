// @vitest-environment node
import { resolveConfig } from 'vite';
import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
});

// Runs the real vite.config.ts as `vite build` would. The process env beats any local .env file.
const build = (url: string) => {
  vi.stubEnv('VITE_API_URL', url);
  return resolveConfig({ configFile: 'vite.config.ts', logLevel: 'silent' }, 'build', 'production', 'production');
};

test.each([
  '',
  '   ',
  '/api',
  'api.example.com',
  '//example.com',
  'ftp://example.com',
  'https://',
  '//',
  'https://user:pw@api.example.test',
  'https://token@api.example.test',
  'https://:pw@api.example.test',
  'https://api.example.test?x=1',
  'https://api.example.test/#frag',
  'https://api.example.test?',
  'https://api.example.test/#',
])(
  'test_production_build_rejects_api_url (%j)',
  async (url) => {
    await expect(build(url)).rejects.toThrow(/VITE_API_URL must be/);
  },
);

test('test_build_error_does_not_echo_the_value', async () => {
  const error: unknown = await build('https://user:hunter2@api.example.test').catch((e: unknown) => e);
  expect(error).toBeInstanceOf(Error);
  const shown = `${(error as Error).message}
${(error as Error).stack}`;
  expect(shown).toMatch(/VITE_API_URL must be/);
  expect(shown).not.toMatch(/hunter2|api\.example\.test/);
});

test.each(['/', 'https://api.example.com', 'https://api.example.com/', 'http://localhost:8000'])(
  'test_production_build_accepts_api_url (%s)',
  async (url) => {
    await expect(build(url)).resolves.toBeDefined();
  },
);

test('test_dev_server_needs_no_api_url', async () => {
  vi.stubEnv('VITE_API_URL', '');
  await expect(
    resolveConfig({ configFile: 'vite.config.ts', logLevel: 'silent' }, 'serve'),
  ).resolves.toBeDefined();
});
