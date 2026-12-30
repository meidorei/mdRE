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
            'src/state/__tests__/{fancyLists,fancyListsHtml,githubAlerts,listBlockBoundaries,listSerialization,multilineBlockquote,tabIndentation}.spec.ts',
            'src/block/base/__tests__/{formatRenderCursor,imeSoftLineBreak,autoPair}.spec.ts',
            'src/__tests__/{getTOC,paragraphGroups,replaceContent,setOptions}.spec.ts',
            'src/inline/__tests__/{initialMarkup,referenceDefinitions}.spec.ts',
            'src/selection/__tests__/{elementAnchorEndpoint,facade,selectionChange}.spec.ts',
            'src/editor/__tests__/{asyncBlockTarget,transactions}.spec.ts',
            'src/ui/paragraphFrontButton/__tests__/drag.spec.ts',
            'src/block/scrollPage/__tests__/documentRebuild.spec.ts',
            'src/utils/__tests__/wordCount.spec.ts',
        ],
        testTimeout: 30000,
    },
});
