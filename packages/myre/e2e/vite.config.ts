import { defineConfig } from 'vite';

export default defineConfig({
    root: 'host',
    server: {
        port: 5174,
        strictPort: true,
    },
    optimizeDeps: {
        // Convert the UMD entry to ESM for the host's lazy import on older engines.
        include: ['intl-segmenter-polyfill/dist/bundled'],
    },
});
