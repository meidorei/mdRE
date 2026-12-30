/// <reference types="vite/client" />

import type { MyRE } from '@myre/core';

declare global {
    interface Window {
        // Debugging handle assigned by main.ts so the editor instance is
        // reachable from the browser devtools console.
        myRE?: MyRE;
    }
}
