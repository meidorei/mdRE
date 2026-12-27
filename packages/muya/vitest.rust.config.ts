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
            'src/state/__tests__/{fancyLists,fancyListsHtml,githubAlerts,listBlockBoundaries,multilineBlockquote}.spec.ts',
            'src/block/base/__tests__/{formatRenderCursor,imeSoftLineBreak,autoPair}.spec.ts',
            'src/__tests__/getTOC.spec.ts',
            'src/inline/__tests__/referenceDefinitions.spec.ts',
            'src/selection/__tests__/{facade,selectionChange}.spec.ts',
            'src/utils/__tests__/wordCount.spec.ts',
        ],
        testTimeout: 30000,
    },
});
