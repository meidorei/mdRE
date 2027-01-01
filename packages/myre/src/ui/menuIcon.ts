import type { FormatIcon, MenuIcon } from './formatIcons';
import { githubAlertIcon, githubAlertType } from '../utils/githubAlerts';
import { h } from '../utils/snabbdom';

export function renderFormatIcon(icon: FormatIcon) {
    return h('svg', {
        attrs: {
            'width': 16,
            'height': 16,
            'viewBox': '0 0 16 16',
            'fill': 'none',
            'stroke': 'currentColor',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            'aria-hidden': 'true',
        },
    }, icon.map(([tag, attrs]) => h(tag, { attrs })));
}

export function renderMenuIcon({ label, icon }: { label: string; icon: MenuIcon }) {
    if (typeof icon !== 'string')
        return h('i.icon.mu-format-icon', renderFormatIcon(icon));

    const type = label.startsWith('github-alert ') ? githubAlertType(label.slice('github-alert '.length)) : null;
    if (type) {
        return h('i.icon.mu-alert-menu-icon', {
            props: { innerHTML: githubAlertIcon(type) },
        });
    }
    return h(
        'i.icon',
        h(
            `i.icon-${label.replace(/\s/g, '-')}`,
            {
                style: {
                    'background': `url(${icon}) no-repeat`,
                    'background-size': '100%',
                },
            },
            '',
        ),
    );
}
