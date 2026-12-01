// The one Node API the e2e files use; the project has no @types/node.
declare module 'node:fs/promises' {
  export function writeFile(path: string, data: Uint8Array): Promise<void>;
}
