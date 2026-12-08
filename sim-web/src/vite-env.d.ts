/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set by the image build (Dockerfile, make image): the version and the short commit. */
  readonly VITE_APP_VERSION?: string;
  readonly VITE_APP_REVISION?: string;
}
