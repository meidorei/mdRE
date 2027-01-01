import { describe, expect, it } from 'vitest';
import { stateFromBlockSpans } from '../../src/state/blockSpans';
import { MarkdownToState } from '../../src/state/markdownToState';
import ExportMarkdown from '../../src/state/stateToMarkdown';
import { rustBlockSpans } from '../../src/utils/rustText';
import { checkRoundTrip, original } from './reference';

const fences = [
    '- Run the tests:\n  ```sh\n  pnpm test\n  ```\n- Done',
    '- a\n  ```\n  x\n  ```\n  tail\n- b',
    '1. Run\n   ```sh\n   pnpm test\n   ```\n2. Done',
    '- ```mermaid\n  graph TD; A-->B\n  ```\n  body\n- b',
    '- 📝\n\n  ~~~~cpp\n  甲  \n    乙\n  ~~~~\n- 复核',
    '- [x] 任务\n  ```js\n  foo()\n  ```\n- [ ] 下一项',
    '- parent\n  - child\n    ```sh\n    $ command\n    ```\n- done',
    '> - 甲\n>   ```sh\n>   echo 📝\n>   ```\n> - 乙',
    '> [!NOTE]\n> - a\n>   ~~~txt\n>   说明\n>   ~~~\n> - b',
    '- ```\n  ```\n- b',
    '- ```js\n\n  console.log(1)\n\n  ```\n- tail',
    '- ```sh\n  echo a\n  ```\n  ~~~txt\n  b\n  ~~~\n- tail',
    '- 甲\n  ````txt\n  ```\n  - 标记\n  ````\n- 乙',
    '- a\n  ```js\n  x\n  ````',
    '- ~~~txt\n  📝\n  ~~~~~  \n  tail\n- next',
    '> - item\n>   ````js\n>   ```\n>   `````  \n>   after\n> - next',
    '12) 标题\n    ~~~ txt\n    a\n    ~~~\n13) 完成',
];

const headings = [
    '- a\n  # b',
    '- a\n\n  # title',
    '- Intro\n  ## Sub\n- Next',
    '- ## Heading\n  body\n- b',
    '1. ### 中文📝 ###\n   后续\n2. ## End',
    '12) 甲\n\n    ####  乙 ##\n\n    继续\n13) 丙',
    '- #\n  body\n- ###### last',
    '- [x] 任务\n  ## 细节\n  说明📝\n- [ ] 下一项',
    '- 上级\n  - 子项\n    ### 子标题\n    后文\n- 返回',
    '> - 甲\n>   ## 内部标题\n>   结束\n> - 乙',
    '> [!NOTE]\n> - ## 内部\n>   说明\n> - 其余',
    '- ## 开始\n  ### 第二个标题\n  ```txt\n  演示\n  ```\n  #### 小结\n  正文\n- 下一项',
    '- 甲\n  ~~~txt\n  A\n  ~~~\n  # 后记 📝\n- 归档',
    '- # 保留 \\#\n  body\n- ## **粗体** [链接](./a.md)',
    '- 项\n  续行\n  ##  子题 ###\n\n  后续',
    '- ###abc\n- ####### seven',
];

function checkItems(inputs: string[], fancyLists: boolean, trimUnnecessaryCodeBlockEmptyLines: boolean) {
    const options = { fancyLists, footnote: true, githubAlerts: true, trimUnnecessaryCodeBlockEmptyLines };
    const parser = new MarkdownToState(options);
    for (const source of inputs) {
        const spans = rustBlockSpans(source, options);
        expect(spans, source).toBeDefined();
        expect(stateFromBlockSpans(source, spans!, trimUnnecessaryCodeBlockEmptyLines), source)
            .toEqual(original(() => parser.generate(source)));
        for (const listIndentation of [1, 2, 3, 4, 'dfm', 'tab'])
            checkRoundTrip(parser, new ExportMarkdown({ listIndentation, fancyLists }), source, source);
    }
}

describe('list items with ATX headings', () => {
    it.each([false, true])('retains hash runs and adjacent blocks with fancyLists=%s', (fancyLists) => {
        checkItems(headings, fancyLists, false);
    });

    it('does not guess where ambiguous headings belong', () => {
        for (const source of [
            '- [x] ## Task',
            '- > # Title',
            '- intro\n  ##\tTitle',
            '- intro\n   ## Title',
            '- title\n  ===',
            '- title\n  ## Tail  ',
            '- ##\u00A0Title',
            '- ## Title\nlazy\n- b',
            '- intro\n  > quote\n  ## Title',
        ]) {
            expect(rustBlockSpans(source), source).toBeUndefined();
        }
    });

    it('rejects stale heading, paragraph and wrap ranges', () => {
        const source = '- a\n  ## 标题📝\n  body\n- b';
        const spans = rustBlockSpans(source)!.slice();
        expect(spans[8]).toBe(34);
        for (const stale of [
            source.replace('## ', '###'),
            source.replace('## ', '# \t'),
            source.replace('  ##', ' x##'),
            source.replace('body', '# hi'),
        ]) {
            expect(stateFromBlockSpans(stale, spans), stale).toBeUndefined();
        }
        for (const [index, value] of [[6, 7], [7, 12], [8, 22], [8, 31], [8, 33], [11, 22]]) {
            const wrong = spans.slice();
            wrong[index] = value;
            expect(stateFromBlockSpans(source, wrong)).toBeUndefined();
        }
    });
});

describe('fenced code in list items', () => {
    it.each([false, true])('retains literal spaces, fence markers and paragraph boundaries with fancyLists=%s', (fancyLists) => {
        for (const trim of [false, true])
            checkItems(fences, fancyLists, trim);
    });

    it('requires an unambiguous close at the content column', () => {
        for (const source of [
            '- a\n  ```js\n  x',
            '- [X] ```ts\n  f()\n  ```\n- [ ] next',
            '- parent\n  -\t```js\n      x\n      ```\n- 末',
            '- a\n  ```js\n x\n  ```',
            '- a\n  ```js\n  x\n   ```',
            '- a\n  ```js\n  x\n  ````~',
            '- a\n  ```js\n  x\n  ~~~',
            '- a\n  ```js\n  x\n  ``` tail\n  ```',
            '- a\n  ```js\n  \tcode\n  ```',
            '- a\n  ```js {#id}\n  code\n  ```',
            '- a\n  ```math\n  x\n  ```',
            '- > quote\n  ```js\n  x\n  ```',
            '- ```js\n- missing\n  ```',
        ]) {
            expect(rustBlockSpans(source), source).toBeUndefined();
        }
    });

    it('rejects stale first, following and quoted ranges as a unit', () => {
        for (const source of [
            '- ```txt\n  a📝\n  b\n  ```\n  tail\n- done',
            '- intro\n  ```txt\n  a📝\n  b\n  ```\n  tail\n- done',
            '> - intro\n>   ```txt\n>   a📝\n>   b\n>   ```\n>   tail\n> - done',
        ]) {
            const spans = rustBlockSpans(source)!.slice();
            const start = source.indexOf('```txt');
            const at = spans.findIndex((n, i) => i % 3 === 0 && n === start);
            expect(at).toBeGreaterThan(0);
            for (const stale of [
                source.replace('```txt', '~~~txt'),
                source.replace('  a📝', ' xa📝'),
                source.replace('  b\n', ' xB\n'),
                source.replace('```\n', '``~\n'),
                source.replace('  tail', '  # hi'),
            ]) {
                expect(stateFromBlockSpans(stale, spans), stale).toBeUndefined();
            }
            const short = spans.slice();
            short[at + 1]--;
            expect(stateFromBlockSpans(source, short)).toBeUndefined();
            if (source.startsWith('>'))
                expect(stateFromBlockSpans(source.replace('>   b', '    b'), spans)).toBeUndefined();
            if (at > 3) {
                const wrong = spans.slice();
                wrong[at + 2] = 22;
                expect(stateFromBlockSpans(source, wrong)).toBeUndefined();
            }
        }
    });
});
