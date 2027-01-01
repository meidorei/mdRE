import type { Middleware } from '@floating-ui/dom';
import type { VNode } from 'snabbdom';
import type { MyRE } from '../../index';
import type { IBaseOptions, IKeyboardShortcutOptions } from '../types';
import type { QuickItem } from './commands';
import type { IQuickInsertMenuItem } from './config';
import type { ISlashRange } from './trigger';
import { size } from '@floating-ui/dom';
import Format from '../../block/base/format';
import { canInsertLabel, replaceBlockByLabel } from '../../block/blockTransforms';
import ParagraphContent from '../../block/content/paragraphContent';
import { getCursorReference } from '../../selection';
import { query } from '../../utils/dom';
import { h, patch } from '../../utils/snabbdom';
import BaseScrollFloat from '../baseScrollFloat';
import { renderMenuIcon } from '../menuIcon';
import { getShortcutHint } from '../shortcuts';
import { slashSections, withSyntaxOptions } from './commands';
import { getLabelFromEvent } from './config';
import { insertCommand } from './insert';
import { searchCommands } from './search';
import { slashRange } from './trigger';

import './index.css';

const ARROW_REPEAT_INTERVAL_MS = 90;

function checkCanInsertFrontMatter(myRE: MyRE, block: ParagraphContent) {
    const { frontMatter } = myRE.options;

    return (
        frontMatter
        && !block.parent?.prev
        && block.parent?.parent?.blockName === 'scrollpage'
    );
}

export class ParagraphQuickInsertMenu extends BaseScrollFloat {
    static pluginName = 'quickInsert';
    public override capturesContentKeydown = true;

    public oldVNode: VNode | null = null;
    private _block: Format | null = null;
    private _range: ISlashRange | null = null;
    private _lastStepTime = -Infinity;
    public override activeItem: QuickItem | null = null;
    public override renderArray: QuickItem[] = [];
    private _renderData: IQuickInsertMenuItem[] = [];
    declare protected options: IBaseOptions & IKeyboardShortcutOptions;

    constructor(myRE: MyRE, options: Partial<IBaseOptions> & IKeyboardShortcutOptions = {}) {
        const name = 'mu-quick-insert';
        super(myRE, name, options);
        this.renderArray = [];
        this.renderData = slashSections(false);
        this.render();
        this.listen();
    }

    get renderData() {
        return this._renderData;
    }

    set renderData(data) {
        this._renderData = data;
        this._lastStepTime = -Infinity;

        this.renderArray = data.flatMap(d => d.children);
        this.activeItem = this.renderArray[0] ?? null;
        this.capturesContentKeydown = !!this.activeItem;
    }

    override listen() {
        super.listen();
        const { eventCenter, editor, domNode } = this.myRE;

        eventCenter.subscribe('content-change', ({ block }) => {
            if (block instanceof ParagraphContent && !editor.isComposing)
                this._update(block);
        });

        // Only paragraphs publish content-change. Headings and table cells
        // also support inline commands, but never accept paragraph replacement.
        eventCenter.attachDOMEvent(domNode, 'input', () => {
            const block = editor.activeContentBlock;
            if (block instanceof Format && !(block instanceof ParagraphContent) && !editor.isComposing)
                this._update(block);
        });
        eventCenter.attachDOMEvent(domNode, 'compositionstart', () => this.hide());
        eventCenter.attachDOMEvent(domNode, 'compositionend', () => {
            const block = editor.activeContentBlock;
            if (block instanceof Format)
                this._update(block);
        });
        eventCenter.attachDOMEvent(this.container!, 'mousedown', event => event.preventDefault());
        eventCenter.subscribe('selection-change', ({ selection }) => {
            if (!this.status || !this._range || !selection)
                return;
            if (selection.kind !== 'text' || !selection.context.isCollapsed
                || selection.context.anchorBlock !== this._block || selection.anchor.offset !== this._range.end) {
                this.hide();
            }
        });

        const handleKeydown = (event: Event) => {
            const selectionResult = editor.selection.getTextSelection();
            const anchorBlock = selectionResult?.anchor.block;
            const isSelectionInSameBlock = selectionResult?.isSelectionInSameBlock;
            if (isSelectionInSameBlock && anchorBlock instanceof ParagraphContent) {
                if (anchorBlock.text)
                    return;

                const label = getLabelFromEvent(event);
                if (label) {
                    event.preventDefault();
                    replaceBlockByLabel({
                        label,
                        block: anchorBlock.parent!,
                        myRE: this.myRE,
                    });
                }
            }
        };

        if (this.options.keyboardShortcuts !== false)
            eventCenter.attachDOMEvent(domNode, 'keydown', handleKeydown);
        eventCenter.subscribe('shortcut-hints-change', () => {
            if (this.status)
                this.render();
        });
        eventCenter.attachDOMEvent(this.container!, 'mousemove', (event: Event) => {
            this.container!.classList.remove('mu-keyboard-navigation');
            if (!(event.target instanceof Element))
                return;

            const itemElement = event.target.closest<HTMLElement>('.item');
            if (!itemElement || !this.container!.contains(itemElement))
                return;

            const item = this.renderArray.find(({ label }) => {
                return label === itemElement.dataset.label;
            });
            if (item && item !== this.activeItem)
                this.activeItem = item;
        });
    }

    override step(direction: 'previous' | 'next', event?: KeyboardEvent) {
        if (!this.renderArray.length)
            return;
        // Only pace OS auto-repeat. A fresh tap can always move or wrap.
        // Never queue a trailing step that could run after keyup or Enter.
        if (event?.repeat) {
            const edge = direction === 'next' ? this.renderArray.at(-1) : this.renderArray[0];
            if (this.activeItem === edge || event.timeStamp - this._lastStepTime < ARROW_REPEAT_INTERVAL_MS)
                return;
        }
        this._lastStepTime = event?.timeStamp ?? -Infinity;
        this.container!.classList.add('mu-keyboard-navigation');
        super.step(direction);
    }

    protected override getPositionMiddleware(): Middleware[] {
        const menu = this.container!;
        return [
            ...super.getPositionMiddleware(),
            // In short windows neither side of the caret may fit the full menu.
            size({
                padding: 8,
                apply: ({ availableHeight }) => {
                    const height = `${Math.max(0, Math.floor(availableHeight))}px`;
                    if (menu.style.getPropertyValue('--mu-quick-insert-room') === height)
                        return;
                    menu.style.setProperty('--mu-quick-insert-room', height);
                    const active = menu.querySelector<HTMLElement>('.item.active');
                    if (active && menu.classList.contains('mu-keyboard-navigation'))
                        this.activeEleScrollIntoView(active);
                },
            }),
        ];
    }

    protected override activeEleScrollIntoView(row: HTMLElement) {
        // Keep a neighbouring option in view and clear the sticky section title.
        // Repeated smooth scrolls would continually restart behind the highlight.
        const menu = this.container!;
        if (menu.scrollHeight <= menu.clientHeight)
            return;
        const bounds = menu.getBoundingClientRect();
        const item = row.getBoundingClientRect();
        const title = row.parentElement!.firstElementChild!.getBoundingClientRect().height;
        const margin = Math.max(0, Math.min(item.height, (bounds.height - title - item.height) / 2));
        const top = bounds.top + title + margin;
        const bottom = bounds.bottom - margin;
        if (item.bottom > bottom)
            menu.scrollTop += Math.ceil(item.bottom - bottom);
        else if (item.top < top)
            menu.scrollTop -= Math.ceil(top - item.top);
    }

    override hide() {
        this._block?.domNode?.removeAttribute('placeholder');
        this._block = null;
        this._range = null;
        this.container!.classList.remove('mu-keyboard-navigation');
        super.hide();
    }

    render() {
        const { scrollElement, activeItem, renderData } = this;
        const { i18n } = this.myRE;
        let children = renderData.map((section) => {
            const titleVnode = h('div.title', i18n.t(section.name).toUpperCase());
            const items = [];

            for (const item of section.children) {
                const { title, subTitle, label, icon } = item;
                const shortCut = getShortcutHint(this.options, label, item.shortCut);
                const iconVnode = h(
                    'div.icon-container',
                    item.glyph ? h('i.icon.syntax-glyph', item.glyph) : renderMenuIcon({ label, icon }),
                );

                const description = h('div.description', [
                    h(
                        'div.big-title',
                        {
                            attrs: { title: `${i18n.t(title)}\n${i18n.t(subTitle)}` },
                        },
                        i18n.t(title),
                    ),
                ]);
                const shortCutVnode = shortCut ? h('div.short-cut', { attrs: { title: shortCut } }, [h('span', shortCut)]) : null;
                const selector
                    = activeItem!.label === label ? 'div.item.active' : 'div.item';
                items.push(
                    h(
                        selector,
                        {
                            dataset: { label },
                            on: {
                                click: () => {
                                    this.selectItem(item);
                                },
                            },
                        },
                        [iconVnode, description, shortCutVnode],
                    ),
                );
            }

            return h('section', [titleVnode, ...items]);
        });

        if (children.length === 0)
            children = [h('div.no-result', i18n.t('No result'))];

        const vnode = h('div', children);

        if (this.oldVNode)
            patch(this.oldVNode, vnode);
        else
            patch(scrollElement!, vnode);

        this.oldVNode = vnode;
    }

    private _update(block: Format) {
        if (block instanceof ParagraphContent) {
            if (/^[/／、]$/.test(block.text))
                block.domNode!.setAttribute('placeholder', this.myRE.i18n.t('Search keyword...'));
            else
                block.domNode!.removeAttribute('placeholder');
        }
        const range = slashRange(block);
        if (!range || this.myRE.isReadOnly) {
            this.hide();
            return;
        }
        this._block = block;
        this._range = range;
        const query = range.text.slice(range.start + 1, range.end);
        this._search(query);
        if (this.renderArray.length === 0 && (range.start > 0 || query.includes(' '))) {
            this.hide();
            return;
        }
        this.show(getCursorReference() ?? block.domNode!);
    }

    private _search(text: string) {
        const { myRE, _block: block, _range: range } = this;
        const inText = !!range && (range.start > 0 || range.end < range.text.length);
        const paragraph = block instanceof ParagraphContent;
        const sections = slashSections(inText).map(({ name, children }) => ({
            name,
            children: children
                .map(item => withSyntaxOptions(item, myRE.options))
                .filter(item => item !== null)
                .filter(({ label, inline }) => {
                    if (inline)
                        return label !== 'hard-break' || paragraph;
                    if (!paragraph || !canInsertLabel(label, myRE))
                        return false;
                    if (label === 'frontmatter')
                        return !inText && checkCanInsertFrontMatter(myRE, block);
                    return !label.startsWith('github-alert ') || block.parent?.parent?.isScrollPage;
                }),
        })).filter(section => section.children.length);
        this.renderData = searchCommands(sections, text, title => myRE.i18n.t(title));
        this.render();
        this.container!.scrollTop = 0;
    }

    override selectItem(item: QuickItem | null) {
        const { _block: block, _range: range } = this;
        this.hide();
        if (item && block && range && this.renderArray.includes(item))
            insertCommand(block, item, range);
    }

    getItemElement(item: QuickItem) {
        const { label } = item;

        return query<HTMLElement>(`[data-label="${label}"]`, this.scrollElement!);
    }
}
