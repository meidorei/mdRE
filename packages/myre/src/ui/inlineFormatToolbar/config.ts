import type { ColorFormatType } from '../../utils/colorSpan';
import { isOsx } from '../../config';
import { formatIcons } from '../formatIcons';

const COMMAND_KEY = isOsx ? '⌘' : 'Ctrl';

const icons = [
    {
        type: 'strong',
        tooltip: 'Emphasize',
        shortcut: `${COMMAND_KEY}+B`,
        icon: formatIcons.strong,
    },
    {
        type: 'em',
        tooltip: 'Italic',
        shortcut: `${COMMAND_KEY}+I`,
        icon: formatIcons.em,
    },
    {
        type: 'u',
        tooltip: 'Underline',
        shortcut: `${COMMAND_KEY}+U`,
        icon: formatIcons.u,
    },
    {
        type: 'del',
        tooltip: 'Strikethrough',
        shortcut: `${COMMAND_KEY}+D`,
        icon: formatIcons.del,
    },
    {
        type: 'mark',
        tooltip: 'Highlight',
        shortcut: `⇧+${COMMAND_KEY}+H`,
        icon: formatIcons.mark,
    },
    {
        type: 'color',
        tooltip: 'Text color',
        shortcut: '',
        icon: formatIcons.color,
    },
    {
        type: 'inline_code',
        tooltip: 'Inline Code',
        shortcut: isOsx ? '⌃+⌘+C' : 'Ctrl+`',
        icon: formatIcons.inline_code,
    },
    {
        type: 'inline_math',
        tooltip: 'Inline Math',
        // Default keybinding is Shift+Cmd/Ctrl+M; was wrongly +E.
        shortcut: `⇧+${COMMAND_KEY}+M`,
        icon: formatIcons.inline_math,
    },
    {
        type: 'link',
        tooltip: 'Link',
        shortcut: `${COMMAND_KEY}+L`,
        icon: formatIcons.link,
    },
    {
        type: 'image',
        tooltip: 'Image',
        shortcut: `⇧+${COMMAND_KEY}+I`,
        icon: formatIcons.image,
    },
    {
        type: 'clear',
        tooltip: 'Eliminate',
        shortcut: `⇧+${COMMAND_KEY}+R`,
        icon: formatIcons.clear,
    },
];

export type FormatToolIcon = typeof icons[number];

export interface IColorSwatch {
    /** `#rrggbb`, or `null` for the default / no-colour swatch. */
    value: string | null;
    label: string;
}

export interface IColorSection {
    type: ColorFormatType;
    title: string;
    swatches: IColorSwatch[];
}

export const TEXT_COLOR_SWATCHES: IColorSwatch[] = [
    { value: null, label: 'Default' },
    { value: '#8f959e', label: 'Gray' },
    { value: '#e64340', label: 'Red' },
    { value: '#ed7b2f', label: 'Orange' },
    { value: '#d9a800', label: 'Yellow' },
    { value: '#2ea121', label: 'Green' },
    { value: '#3370ff', label: 'Blue' },
    { value: '#7b61ff', label: 'Purple' },
];

export const BACKGROUND_COLOR_SWATCHES: IColorSwatch[] = [
    { value: null, label: 'No background' },
    { value: '#f2f3f5', label: 'Gray' },
    { value: '#fde2e2', label: 'Red' },
    { value: '#feead2', label: 'Orange' },
    { value: '#fff3c4', label: 'Yellow' },
    { value: '#def5d9', label: 'Green' },
    { value: '#e1eaff', label: 'Blue' },
    { value: '#ede7ff', label: 'Purple' },
    { value: '#dee0e3', label: 'Gray' },
    { value: '#c9cdd4', label: 'Gray' },
    { value: '#fbbfbc', label: 'Red' },
    { value: '#ffd4a8', label: 'Orange' },
    { value: '#ffe58f', label: 'Yellow' },
    { value: '#b7eb8f', label: 'Green' },
    { value: '#a8c0ff', label: 'Blue' },
    { value: '#c9b8ff', label: 'Purple' },
];

export const COLOR_SECTIONS: IColorSection[] = [
    { type: 'color', title: 'Text color', swatches: TEXT_COLOR_SWATCHES },
    {
        type: 'bg_color',
        title: 'Background color',
        swatches: BACKGROUND_COLOR_SWATCHES,
    },
];

export default icons;
