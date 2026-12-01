/** Root package.json version, baked in by vite.config.ts. */
declare const __APP_VERSION__: string;
/** Git SHA the client was built from (the GIT_SHA env var), or 'dev' when built without one. */
declare const __BUILD_SHA__: string;

interface ImportMetaEnv {
  /** "1" builds the dice lab into a production bundle, for screenshots. */
  readonly VITE_LAB?: string;
}
