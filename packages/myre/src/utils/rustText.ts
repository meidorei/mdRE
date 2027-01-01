import type { ILexOption } from './marked/types';
import logger from './logger';

// Defined only by the Windows build. Standalone MyRE and Electron retain
// their original implementations without fetching any runtime resources.
declare const __MYRE_TEXT_WASM__: string;

interface ITextExports extends WebAssembly.Exports {
    memory: WebAssembly.Memory;
    input: (length: number, ascii: number) => number;
    measure: (withKey: number) => number;
    content_key: () => bigint;
    fence_width: (tilde: number) => number;
    parse_blocks: (flags: number) => number;
    spans: () => number;
    scan_inline: () => number;
    scan_backticks: () => number;
    backticks: () => number;
    runs: () => number;
}

let moduleExports: ITextExports | null | undefined;
let encoder: TextEncoder | undefined;
const nonAscii = /[\u0080-\uFFFF]/;

function isTextModule(api: WebAssembly.Exports): api is ITextExports {
    return api.memory instanceof WebAssembly.Memory
        && typeof api.input === 'function'
        && typeof api.measure === 'function'
        && typeof api.content_key === 'function'
        && typeof api.fence_width === 'function'
        && typeof api.parse_blocks === 'function'
        && typeof api.spans === 'function'
        && typeof api.scan_inline === 'function'
        && typeof api.scan_backticks === 'function'
        && typeof api.backticks === 'function'
        && typeof api.runs === 'function';
}

function loadTextModule(): ITextExports {
    // Allocate once without iterating the entire module as individual strings.
    const binary = atob(__MYRE_TEXT_WASM__);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++)
        bytes[i] = binary.charCodeAt(i);
    const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes));
    if (!isTextModule(instance.exports))
        throw new Error('Unexpected MyRE text exports');
    return instance.exports;
}

export function copyUtf16(text: string, units: Uint16Array) {
    let index = 0;
    const chunk = 4096;
    if (text.length >= chunk * 2) {
        // A few non-ASCII edits need not put a whole document on charCodeAt.
        // Borrow the unwritten tail of the destination as a byte buffer. The
        // last chunk always takes the exact copy below, overwriting scratch.
        const scratch = new Uint8Array(units.buffer, units.byteOffset + units.byteLength - chunk, chunk);
        encoder ??= new TextEncoder();
        // Bound speculative work for predominantly non-ASCII documents.
        let misses = 0;
        while (index + 2 * chunk <= text.length && misses < 2) {
            const end = index + chunk;
            // Only ASCII fits one UTF-8 byte per unit. Any split surrogate
            // also fails this check and is copied from the original string.
            if (encoder.encodeInto(text.slice(index, end), scratch).read === chunk) {
                units.set(scratch, index);
                index = end;
            }
            else {
                misses++;
                for (; index < end; index++)
                    units[index] = text.charCodeAt(index);
            }
        }
    }
    for (; index < text.length; index++)
        units[index] = text.charCodeAt(index);
}

/**
 * Synchronous only. Never retain a view into the module across calls.
 * @internal
 */
export function withTextModule<T>(run: (api: ITextExports) => T): T | undefined {
    if (typeof __MYRE_TEXT_WASM__ === 'undefined' || moduleExports === null)
        return;
    try {
        return run(moduleExports ??= loadTextModule());
    }
    catch {
        // A blocked module, incompatible runtime or trap must not lose an edit.
        moduleExports = null;
        logger('MyRE').warn('WebAssembly text operations unavailable, using the built-in parser.');
    }
}

// Fetch memory.buffer after the Rust allocation: growing WebAssembly
// memory invalidates any view from an earlier call.
function withText<T>(text: string, run: (api: ITextExports) => T): T | undefined {
    return withTextModule((api) => {
        // UTF-8 fits in exactly one byte per UTF-16 unit only for ASCII.
        // Sample both ends to avoid a wasted copy on multilingual text,
        // then use encodeInto's actual read count to validate the entire input.
        if (text.length >= 256 && !nonAscii.test(text.slice(0, 256)) && !nonAscii.test(text.slice(-256))) {
            const address = api.input(text.length, 1);
            if (!address)
                return;
            const bytes = new Uint8Array(api.memory.buffer, address, text.length);
            encoder ??= new TextEncoder();
            if (encoder.encodeInto(text, bytes).read === text.length)
                return run(api);
        }
        // Preserve isolated surrogates and all non-ASCII text verbatim.
        const address = api.input(text.length, 0);
        if (!address)
            return;
        const units = new Uint16Array(api.memory.buffer, address, text.length);
        copyUtf16(text, units);
        return run(api);
    });
}

export function rustMeasure(markdown: string, withKey: boolean) {
    return withText(markdown, (api) => {
        const address = api.measure(Number(withKey));
        const view = new DataView(api.memory.buffer, address, 24);
        return {
            wordCount: {
                word: view.getUint32(0, true),
                paragraph: view.getUint32(4, true),
                character: view.getUint32(8, true),
                all: view.getUint32(12, true),
            },
            contentKey: withKey ? view.getBigUint64(16, true) : 0n,
        };
    });
}

export function rustContentKey(markdown: string) {
    return withText(markdown, api => BigInt.asUintN(64, api.content_key()));
}

export function rustFenceWidth(text: string, marker: '`' | '~') {
    return withText(text, api => api.fence_width(Number(marker === '~')));
}

// With no options, only the option-independent subset may be returned.
// Otherwise use the same defaults as MarkdownToState for this specific call.
function syntaxFlags(options?: ILexOption) {
    if (!options)
        return 0;
    return (options.frontMatter !== false ? 1 : 0)
        | (options.texMathDollars !== false ? 2 : 0)
        | (options.texMathGfm ? 4 : 0)
        | (options.githubAlerts ? 8 : 0)
        | (options.multilineBlockquote ? 16 : 0)
        | (options.footnote ? 32 : 0);
}

/**
 * Borrowed until the next call. Consume immediately, never store in the document.
 * An optional trace records a rejected parse, never the input or a stale result.
 */
export function rustBlockSpans(markdown: string, options?: ILexOption, trace?: { fallback?: number }) {
    if (trace)
        trace.fallback = undefined;
    return withText(markdown, (api) => {
        const count = api.parse_blocks(syntaxFlags(options));
        if (count)
            return new Uint32Array(api.memory.buffer, api.spans(), count * 3);
        if (trace)
            trace.fallback = typeof api.block_fallback === 'function' ? Number(api.block_fallback()) : 0;
    });
}

/** A code-span reader can outlive further parses. Give it an independent index. */
export function rustBackticks(source: string) {
    return withText(source, (api) => {
        const count = api.scan_backticks();
        if (count)
            return new Uint32Array(api.memory.buffer, api.backticks(), count * 4).slice();
    });
}

/** Nested inline frames can re-enter this module. Copy only the mixed index. */
export function rustInlineRuns(source: string): 'literal' | Uint32Array | undefined {
    if (source.length < 4)
        return;
    return withText(source, (api) => {
        const count = api.scan_inline();
        if (count === -1)
            return 'literal' as const;
        if (count > 0)
            return new Uint32Array(api.memory.buffer, api.runs(), count * 2).slice();
    });
}
