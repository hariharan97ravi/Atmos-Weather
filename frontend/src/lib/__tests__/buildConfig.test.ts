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

test.each(['', '   ', '/api', 'api.example.com', '//example.com', 'ftp://example.com', 'https://', '//'])(
  'test_production_build_rejects_api_url (%j)',
  async (url) => {
    await expect(build(url)).rejects.toThrow(/VITE_API_URL must be/);
  },
);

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
