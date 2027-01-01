// Config modules are also used without a DOM. Only the renderer creates VNodes.
export type FormatIcon = Array<['path' | 'rect' | 'circle', Record<string, string | number>]>;
export type MenuIcon = string | FormatIcon;

function stroke(d: string, width = 1.45): FormatIcon {
    return [['path', { 'd': d, 'stroke-width': width }]];
}

export const formatIcons = {
    strong: stroke('M4.4 8h4.65c1.75 0 3.05.96 3.05 2.67 0 1.73-1.26 2.68-3.05 2.68H4.4V2.65h4.12c1.86 0 3.04.91 3.04 2.59C11.56 6.88 10.26 8 8.55 8', 1.9),
    em: stroke('M7.1 2.7h5.2M3.7 13.3h5.2M9.72 2.7 6.28 13.3', 1.6),
    u: stroke('M4.25 2.4v5.15a3.75 3.75 0 0 0 7.5 0V2.4M2.95 13.75h10.1', 1.48),
    del: stroke('M11.38 4.78c-.25-1.64-1.84-2.4-3.55-2.4-1.86 0-3.44.95-3.44 2.55 0 1.91 2.25 2.61 3.75 3.05 1.7.51 3.44 1.09 3.44 2.88 0 1.77-1.69 2.76-3.68 2.76-2.01 0-3.47-.79-3.91-2.48M2 8h12', 1.43),
    mark: stroke('m4.98 7.68 5.53-5.53a.91.91 0 0 1 1.29 0l2.03 2.03a.91.91 0 0 1 0 1.29L8.3 11 4.98 7.68ZM5.2 7.95 2.6 10.56h1.6l1.12 1.12 2-1.99M1.95 13.6h8.1', 1.32),
    color: stroke('M3.18 13.25 7.66 2.78a.41.41 0 0 1 .76 0l4.43 10.47M4.58 10.07h6.88', 1.48),
    inline_code: stroke('m4.62 4.69-3.1 3.3 3.1 3.3M11.38 4.69l3.1 3.3-3.1 3.3M9.37 2.61 6.63 13.39', 1.36),
    inline_math: stroke('M2.67 5.2c.56-1.29 1.42-1.91 2.62-1.91 3.51 0 2.74 9.42 5.96 9.42 1.08 0 1.99-.65 2.48-1.94M2.38 11.49c.48.88 1.21 1.23 2 1.23 3.43 0 4.3-9.43 7.47-9.43.7 0 1.33.39 1.83 1.01', 1.63),
    link: stroke('M7.27 9.24a3.1 3.1 0 0 1 0-4.36l1.89-1.9a2.93 2.93 0 1 1 4.11 4.17l-1.02 1M8.73 6.76a3.1 3.1 0 0 1 0 4.36l-1.89 1.9a2.93 2.93 0 1 1-4.11-4.17l1.02-1'),
    image: [
        ['rect', { 'x': 1.95, 'y': 2.43, 'width': 12.1, 'height': 11.14, 'rx': 1.75, 'stroke-width': 1.35 }],
        ['circle', { cx: 5.48, cy: 5.91, r: 1.14, stroke: 'none', fill: 'currentColor' }],
        ...stroke('m2.3 11.63 2.67-2.66 2.18 2.12 3.68-3.78 3.03 3.02', 1.34),
    ],
    clear: stroke('M6.37 13.33 2.15 9.2a1.1 1.1 0 0 1 0-1.54l5.24-5.27a1.1 1.1 0 0 1 1.55 0l4.16 4.12c.42.45.42 1.11 0 1.55l-5.22 5.27H6.37Zm-1.6-8.17 5.69 5.63M6.4 13.33h7.55', 1.38),
} satisfies Record<string, FormatIcon>;

// These delimiters must fit the same 16px slot regardless of the system font.
export const linkSyntaxIcons = {
    autoLink: stroke('M5.7 4 1.75 8l3.95 4M10.3 4l3.95 4-3.95 4'),
    anchorLink: stroke('M2.7 5.7h11.1M2.2 10.3h11.1M6.6 2 4.3 14M11.7 2 9.4 14'),
    referenceLink: stroke('M6.25 2.6H3.4v10.8h2.85M9.75 2.6h2.85v10.8H9.75'),
    referenceImage: stroke('M2 3.35v5.9M2 12.5v.1M8.5 2.75H6v10.5h2.5M11.75 2.75h2.5v10.5h-2.5'),
    linkDefinition: stroke('M4.4 2.6H2v10.8h2.4M7.4 2.6h2.4v10.8H7.4M13.8 5.65v.2M13.8 10.15v.2'),
};
