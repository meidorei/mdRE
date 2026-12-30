import type { IInlineFeatures } from './types';

const DEFAULT_FEATURES: Readonly<IInlineFeatures> = {
    cjkEmphasis: true,
    superSubScript: true,
    footnote: false,
    texMathDollars: true,
    texMathGfm: false,
    texMathSingleBackslash: false,
    texMathDoubleBackslash: false,
    highlightSyntax: false,
    inlineDiff: false,
};

export const INLINE_FEATURE_KEYS = Object.keys(DEFAULT_FEATURES) as readonly (keyof IInlineFeatures)[];

export function resolveInlineFeatures(options?: Partial<IInlineFeatures>): IInlineFeatures {
    // Most callers pass the complete editor options. Keep only syntax flags
    // on each parse frame, preserving explicit overrides of the defaults.
    const features = { ...DEFAULT_FEATURES };
    if (options) {
        for (const key of INLINE_FEATURE_KEYS) {
            if (Object.prototype.propertyIsEnumerable.call(options, key))
                features[key] = options[key]!;
        }
    }
    return features;
}
