/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "true" shows the development sign-in button in a production build (see Dockerfile.web). */
  readonly VITE_DEV_LOGIN?: string
}
