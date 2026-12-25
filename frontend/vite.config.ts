import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The editor is one intentional chunk; raise the warning limit instead of splitting a local app.
  build: { chunkSizeWarningLimit: 900 },
});
