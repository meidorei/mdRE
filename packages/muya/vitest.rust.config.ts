import { defineConfig } from 'vitest/config';

// Run the same conformance assertions with the desktop's compiled artifact.
export default defineConfig({
    test: {
        environment: 'happy-dom',
        setupFiles: ['./test/rust/setup.ts'],
        include: [
            'test/rust/**/*.spec.ts',
            'test/spec/**/*.spec.ts',
            'test/inline-spec/**/*.spec.ts',
            'src/state/__tests__/{blockSerialization,markdownToState,headingRoundTrip,flushPendingOps,stateToMarkdown}.spec.ts',
            'src/utils/__tests__/wordCount.spec.ts',
        ],
        testTimeout: 30000,
    },
});
