// The few Node APIs the e2e files and the assets check use; the project has no @types/node.
declare module 'node:fs/promises' {
  export function writeFile(path: string, data: Uint8Array | string): Promise<void>;
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
}
declare module 'node:fs' {
  export function readdirSync(path: URL): string[];
  export function statSync(path: URL): { size: number };
  export function readFileSync(path: URL, encoding: 'utf8'): string;
}
declare module 'node:buffer' {
  // Playwright sends a Buffer's bytes as they are; a plain Uint8Array would be sent as text.
  export const Buffer: { from(data: Uint8Array): Uint8Array };
}
// Only CI is read (e2e/clip.ts), which GitHub Actions sets.
declare const process: { env: Record<string, string | undefined> };
