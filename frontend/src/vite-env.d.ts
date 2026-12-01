/// <reference types="vite/client" />

interface ImportMetaEnv {
  // Public address of our API proxy. Variables with this prefix ship to every browser: never a secret.
  readonly VITE_API_URL?: string;
}
