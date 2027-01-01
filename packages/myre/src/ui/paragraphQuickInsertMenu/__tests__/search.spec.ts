// @vitest-environment happy-dom
import type ParagraphContent from '../../../block/content/paragraphContent';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { en, zhCN } from '../../../locales';
import { MyRE } from '../../../myre';
import { ParagraphQuickInsertMenu } from '../index';

// Characterization of `ParagraphQuickInsertMenu.search()` + `render()`:
//   • `search('')` returns the full MENU_CONFIG (frontmatter included when the
//     cursor block can host front matter — an empty paragraph at the document
//     start with `frontMatter: true`).
//   • `search(localizedFragment)` matches names and aliases, keeps sections that have a
//     match, sets `child.i18nTitle`, and sorts the surviving sections by their
//     best child score (ascending = best first).
//   • `search('zzzzz')` yields `renderData === []` and `render()` paints a
//     `.no-result` node carrying the localized "No result".
//
// We boot a real MyRE with the zh-CN locale (mirrors localeRefresh.spec /
// updateParagraph.spec), construct the menu directly, and point `menu.block` at
// the booted empty paragraph's content leaf — exactly what `listen()` does when
// the `/` trigger fires.

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MYRE_VERSION' in window;
    originalVersion = window.MYRE_VERSION;
    window.MYRE_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length) {
        const host = bootedHosts.pop()!;
        host.remove();
    }
    if (hadVersion)
        window.MYRE_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MYRE_VERSION;
});

function bootMyRE(markdown: string): MyRE {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const myRE = new MyRE(host, {
        markdown,
        locale: zhCN,
    } as ConstructorParameters<typeof MyRE>[1]);
    myRE.init();
    bootedHosts.push(myRE.domNode);
    return myRE;
}

// Boot the editor over a single empty paragraph and hand back the menu with its
// `block` already pointed at the paragraph's content leaf.
// White-box view onto the menu's private `_block` field and `_search` method,
// which these characterization tests drive directly.
interface IMenuView {
    _block: ParagraphContent | null;
    _search: (text: string) => void;
    renderData: ParagraphQuickInsertMenu['renderData'];
    renderArray: ParagraphQuickInsertMenu['renderArray'];
    scrollElement: ParagraphQuickInsertMenu['scrollElement'];
    activeItem: ParagraphQuickInsertMenu['activeItem'];
}

function bootMenu(): { myRE: MyRE; menu: IMenuView } {
    const myRE = bootMyRE('\n');
    const menu = new ParagraphQuickInsertMenu(myRE) as unknown as IMenuView;
    const first = myRE.editor.scrollPage!.firstContentInDescendant()!;
    menu._block = first as unknown as ParagraphContent;

    return { myRE, menu };
}

describe('paragraphQuickInsertMenu search() — zh-CN localized matching', () => {
    it('search("") returns the full menu config (frontmatter included on an empty doc-start paragraph)', () => {
        const { menu } = bootMenu();

        menu._search('');

        const sectionNames = menu.renderData.map(d => d.name);
        expect(sectionNames).toEqual([
            'basic blocks',
            'Inline formats',
            'headings',
            'advanced blocks',
            'list blocks',
            'diagrams',
            'More syntax',
        ]);

        // An empty paragraph at the document start with frontMatter:true can host
        // front matter, so the basic-blocks section keeps its frontmatter entry.
        const basic = menu.renderData.find(d => d.name === 'basic blocks')!;
        expect(basic.children.map(c => c.label)).toEqual([
            'paragraph',
            'thematic-break',
            'frontmatter',
        ]);

        // h1-h6 are "headings" in CommonMark, not "headers" (#3811).
        const headings = menu.renderData.find(d => d.name === 'headings')!;
        expect(headings.children.map(c => c.title)).toEqual([
            'Heading 1',
            'Heading 2',
            'Heading 3',
            'Heading 4',
            'Heading 5',
            'Heading 6',
        ]);
    });

    it('search(localized fragment) keeps only sections whose i18nTitle matched', () => {
        const { menu } = bootMenu();

        // '代码块' is the zh-CN translation of 'Code Block'.
        menu._search('代码');

        expect(menu.renderData.map(d => d.name)).toEqual(['advanced blocks']);
        const matched = menu.renderData[0].children;
        expect(matched.map(c => c.label)).toEqual(['code-block']);
        // search() stamps the localized title onto the matched child.
        expect(matched[0].i18nTitle).toBe('代码块');
        // Each result has a rank, including exact matches.
        expect(typeof matched[0].score).toBe('number');
    });

    it('an exact localized title match scores ~0 and surfaces as the section', () => {
        const { menu } = bootMenu();

        // '表格' is the zh-CN translation of 'Table Block'.
        menu._search('表格');

        // 'table' (advanced blocks) is the exact match and sorts first.
        expect(menu.renderData[0].name).toBe('advanced blocks');
        const best = menu.renderData[0].children[0];
        expect(best.label).toBe('table');
        expect(best.i18nTitle).toBe('表格');
        expect(best.score).toBeLessThan(0.001);
    });

    it('a multi-section match is sorted by best child score (best section first)', () => {
        const { menu } = bootMenu();

        // The character '表' appears in '表格' (Table Block, advanced blocks) and
        // in '任务列表'/etc. (list blocks), so two sections match.
        menu._search('表');

        expect(menu.renderData.length).toBeGreaterThan(1);
        // 'advanced blocks' (table, best score) sorts ahead of 'list blocks'.
        expect(menu.renderData[0].name).toBe('advanced blocks');
        expect(menu.renderData[0].children[0].label).toBe('table');

        // Sections are ordered by ascending best-child score.
        const bestScores = menu.renderData.map(d => d.children[0].score!);
        const sorted = [...bestScores].sort((a, b) => a - b);
        expect(bestScores).toEqual(sorted);
    });

    it('search("zzzzz") yields empty renderData', () => {
        const { menu } = bootMenu();

        menu._search('zzzzz');

        expect(menu.renderData).toEqual([]);
        expect(menu.renderArray).toEqual([]);
        expect(menu.activeItem).toBeNull();
    });

    it.each([
        ['超链接', 'link'],
        ['链接', 'link'],
        ['Link', 'link'],
        ['URL', 'link'],
        ['href', 'link'],
        ['autolink', 'auto-link'],
        ['邮箱', 'auto-link'],
        ['锚点', 'anchor-link'],
        ['anchor link', 'anchor-link'],
        ['图片', 'image'],
        ['IMG', 'image'],
        ['image', 'image'],
        ['表格', 'table'],
        ['table', 'table'],
        ['代码', 'code-block'],
        ['code', 'code-block'],
        ['行内代码', 'inline_code'],
        ['inline code', 'inline_code'],
        ['bold', 'strong'],
        ['粗体', 'strong'],
        ['加粗', 'strong'],
        ['斜体', 'em'],
        ['italic', 'em'],
        ['高亮', 'mark'],
        ['underline', 'u'],
        ['删除线', 'del'],
        ['行内公式', 'inline_math'],
        ['sup', 'sup'],
        ['下标', 'sub'],
        ['h2', 'atx-heading 2'],
        ['二级标题', 'atx-heading 2'],
        ['标题2', 'atx-heading 2'],
        ['todo', 'task-list'],
        ['无序列表', 'bullet-list'],
        ['quote', 'block-quote'],
        ['分隔线', 'thematic-break'],
        ['流程图', 'diagram flowchart'],
        ['mermaid', 'diagram mermaid'],
    ])('matches only %s in both Chinese and English', (query, label) => {
        const { myRE, menu } = bootMenu();
        for (const locale of [zhCN, en]) {
            myRE.locale(locale);
            menu._search(query);
            expect(menu.renderArray.map(item => item.label)).toEqual([label]);
        }
    });

    it.each([
        ['lianjie', 'link'],
        ['lian jie', 'link'],
        ['liánjiē', 'link'],
        ['chaoLianJie', 'link'],
        ['clj', 'link'],
        ['LJ', 'link'],
        ['tupian', 'image'],
        ['tupi', 'image'],
        ['tp', 'image'],
        ['biaoge', 'table'],
        ['bg', 'table'],
        ['biaoti2', 'atx-heading 2'],
        ['bt2', 'atx-heading 2'],
        ['erjibiaoti', 'atx-heading 2'],
        ['ejbt', 'atx-heading 2'],
        ['jiacu', 'strong'],
        ['jc', 'strong'],
        ['cuti', 'strong'],
        ['xieti', 'em'],
        ['scx', 'del'],
        ['xiahuaxian', 'u'],
        ['gaoliang', 'mark'],
        ['daimakuai', 'code-block'],
        ['dmk', 'code-block'],
        ['hangneidaima', 'inline_code'],
        ['hngs', 'inline_math'],
        ['daiban', 'task-list'],
        ['rwlb', 'task-list'],
        ['yinyong', 'block-quote'],
        ['wuxuliebiao', 'bullet-list'],
        ['liuchengtu', 'diagram flowchart'],
        ['shixutu', 'diagram sequence'],
        ['fgx', 'thematic-break'],
        ['mulu', 'toc'],
        ['zidonglianjie', 'auto-link'],
        ['mdlj', 'anchor-link'],
    ])('finds the intended command by pinyin %s independent of the interface language', (query, label) => {
        const { menu, myRE } = bootMenu();
        for (const locale of [zhCN, en]) {
            myRE.locale(locale);
            menu._search(query);
            expect(menu.renderArray.map(item => item.label)).toEqual([label]);
        }
    });

    it('only returns the requested group for pinyin category names', () => {
        const { menu } = bootMenu();
        for (const term of ['bt', 'biaoti']) {
            menu._search(term);
            expect(menu.renderArray.map(item => item.label)).toEqual(
                [1, 2, 3, 4, 5, 6].map(level => `atx-heading ${level}`),
            );
        }
        menu._search('liebiao');
        expect(menu.renderArray.map(item => item.label)).toEqual(['order-list', 'bullet-list', 'task-list']);
    });

    it('does not match example text or guess unrelated commands after a valid result', () => {
        const { menu } = bootMenu();
        menu._search('hea');
        expect(menu.renderArray.map(item => item.label)).toEqual(
            [1, 2, 3, 4, 5, 6].map(level => `atx-heading ${level}`),
        );
        for (const term of ['Lorem', 'Ipsum', 'linnnk', '图片表格']) {
            menu._search(term);
            expect(menu.renderArray).toEqual([]);
            expect(menu.activeItem).toBeNull();
        }
    });

    it('keeps extension-only syntax gated, including after preferences change', () => {
        const { myRE, menu } = bootMenu();
        for (const enabled of [false, true, false]) {
            myRE.setOptions({ footnote: enabled, inlineDiff: enabled, texMathDollars: enabled, githubAlerts: enabled });
            menu._search('');
            const labels = new Set(menu.renderArray.map(item => item.label));
            for (const label of ['footnote', 'diff-add', 'diff-del', 'math-block', 'inline_math', 'github-alert NOTE'])
                expect(labels.has(label), label).toBe(enabled);
        }
    });

    it('finds extended numbering and fenced quotes only when enabled', () => {
        const { myRE, menu } = bootMenu();
        for (const enabled of [false, true, false]) {
            myRE.setOptions({ fancyLists: enabled, multilineBlockquote: enabled });
            for (const [term, label] of [
                ['多行引用', 'multiline-quote'],
                ['dhyy', 'multiline-quote'],
                ['字母列表', 'alpha-list'],
                ['luoma', 'roman-list'],
                ['auto numbering', 'auto-list'],
            ]) {
                menu._search(term);
                expect(menu.renderArray.map(item => item.label), term).toEqual(enabled ? [label] : []);
            }
        }
    });
});

describe('paragraphQuickInsertMenu render() — DOM output', () => {
    it('a no-match search paints a single localized .no-result node', () => {
        const { menu } = bootMenu();

        // search() calls render() internally; the no-result node lands in the DOM.
        menu._search('zzzzz');

        const noResult = menu.scrollElement!.querySelector('.no-result');
        expect(noResult).not.toBeNull();
        // '无结果' is the zh-CN translation of 'No result'.
        expect(noResult!.textContent).toBe('无结果');
        expect(menu.scrollElement!.querySelectorAll('section').length).toBe(0);
    });

    it('a match renders one <section> per matched group with exactly one .item.active', () => {
        const { menu } = bootMenu();

        menu._search('表');

        const sections = menu.scrollElement!.querySelectorAll('section');
        expect(sections.length).toBe(menu.renderData.length);

        // The first child of the first (best) section is the active item.
        expect(menu.activeItem!.label).toBe('table');
        const active = menu.scrollElement!.querySelectorAll('.item.active');
        expect(active.length).toBe(1);
        expect((active[0] as HTMLElement).dataset.label).toBe('table');
    });

    it('renderArray is the flattened children of every matched section', () => {
        const { menu } = bootMenu();

        menu._search('列表');

        const flattened = menu.renderData.flatMap(d => d.children);
        expect(menu.renderArray).toEqual(flattened);
        // activeItem defaults to the first flattened child.
        expect(menu.activeItem).toBe(menu.renderArray[0]);
    });
});
