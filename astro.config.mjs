// @ts-check
import { defineConfig } from 'astro/config';

// Everything runs client-side in the browser: no server, no uploads, fully static.
// This makes the tool private (images never leave the device) and trivial to host anywhere.
export default defineConfig({
  server: { port: 4321, host: true },
});
