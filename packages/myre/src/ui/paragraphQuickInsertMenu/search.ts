import type { QuickItem } from './commands';
import type { IQuickInsertMenuItem } from './config';
import { zhCN } from '../../locales/zh-CN';
import { zhTW } from '../../locales/zh-TW';
import { pinyin } from './pinyin';

const aliases: Record<string, string[]> = {
    'paragraph': ['p', 'text', '正文', '段落', '文本'],
    'thematic-break': ['hr', 'divider', 'rule', '分隔线', '分割线', '水平线'],
    'frontmatter': ['metadata', 'yaml', '前置元数据', '元数据', '文档头'],
    'table': ['table', '表格'],
    'math-block': ['math', 'latex', 'block math', '公式块', '块级公式', '数学块', '公式'],
    'html-block': ['html', 'html 代码块'],
    'code-block': ['code', 'fence', '代码', '代码段'],
    'block-quote': ['quote', 'blockquote', '引用块', '引文'],
    'order-list': ['ol', 'ordered list', 'list', '编号列表', '数字列表', '列表'],
    'bullet-list': ['ul', 'unordered list', 'list', '项目符号', '列表'],
    'task-list': ['task', 'todo', 'checkbox', 'checklist', 'list', '待办', '复选框', '清单', '列表'],
    'diagram vega-lite': ['vega-lite', '图表', 'chart', 'diagram'],
    'diagram mermaid': ['图表', 'diagram'],
    'diagram plantuml': ['uml', '图表', 'diagram'],
    'diagram flowchart': ['流程图', '图表', 'diagram'],
    'diagram sequence': ['时序图', '序列图', '图表', 'diagram'],
    'github-alert NOTE': ['note', '注释', '备注'],
    'github-alert TIP': ['tip', '技巧', '提示'],
    'github-alert IMPORTANT': ['important', '重要'],
    'github-alert WARNING': ['warning', '警告'],
    'github-alert CAUTION': ['caution', '小心', '注意'],
    'link': ['hyperlink', 'url', 'href', '链接', '网址', '超連結', '連結'],
    'image': ['img', 'picture', 'photo', '图像', '插图', '照片'],
    'strong': ['b', 'bold', 'strong', '粗体'],
    'em': ['i', 'em', 'emphasis', '斜体字'],
    'u': ['u', '下划'],
    'del': ['del', 'strike', '删除', '划掉'],
    'mark': ['mark', '标记', '荧光笔'],
    'sup': ['sup', '上角标'],
    'sub': ['sub', '下角标'],
    'inline_code': ['icode', '行内代码', '内联代码', '代码片段'],
    'inline_math': ['imath', 'inline latex', '行内公式', '内联公式', '行内数学', '公式'],
    'hard-break': ['br', 'line break', '换行'],
    'kbd': ['kbd', '按键', '键盘'],
    'emoji': ['表情'],
    'auto-link': ['automatic link', 'email', '邮箱', '邮件地址'],
    'anchor-link': ['anchor', 'fragment', '锚点', '标题链接', '页内链接', '文档内链接'],
    'multiline-quote': ['fenced quote', 'multiline blockquote', '多行引用块'],
    'alpha-list': ['alphabetic list', 'list', '字母编号', '列表'],
    'roman-list': ['roman', 'list', '罗马列表', '罗马数字', '列表'],
    'auto-list': ['auto numbering', 'list', '自动编号列表', '列表'],
    'reference-link': ['ref', 'ref link', '引用链接'],
    'reference-image': ['ref img', '引用图片'],
    'link-definition': ['ref def', '引用定义'],
    'footnote': ['footnote', 'fn', '脚注'],
    'footnote-definition': ['fn def', '脚注定义'],
    'diff-add': ['diff', 'add', '新增', '行内差异'],
    'diff-del': ['diff', 'remove', '移除', '行内差异'],
    'toc': ['toc', '目录', '文档目录'],
};

for (let level = 1; level <= 6; level++) {
    aliases[`atx-heading ${level}`] = [
        `h${level}`,
        `header${level}`,
        `${'一二三四五六'[level - 1]}级标题`,
        `${level}级标题`,
        '#'.repeat(level),
    ];
}

const chinese: Record<string, string>[] = [zhCN.resource, zhTW.resource];

function normalize(text: string) {
    return text.normalize('NFKD').toLowerCase().replace(/[\p{M}\s_-]+/gu, '');
}

// Never search examples or descriptions. "link" must not match "line", and
// exact aliases like "图片" take precedence over "引用式图片".
function rank(item: QuickItem, title: string, term: string) {
    const names = [title, item.title, item.label, ...chinese.map(locale => locale[item.title]), ...(aliases[item.label] ?? [])];
    let score = Infinity;
    if (term.length > 1) {
        for (const spelling of pinyin.get(item.label) ?? []) {
            if (spelling === term)
                return 0;
            if (spelling.startsWith(term))
                score = 1;
        }
    }
    for (const name of names) {
        if (!name)
            continue;
        const key = normalize(name);
        if (key === term)
            return 0;
        if (key.startsWith(term))
            score = 1;
        else if (/\p{Script=Han}/u.test(term) && key.includes(term))
            score = Math.min(score, 2);
    }
    return score;
}

export function searchCommands(
    sections: IQuickInsertMenuItem[],
    query: string,
    translate: (title: string) => string,
) {
    if (!query)
        return sections;
    const term = normalize(query);
    if (!term)
        return [];

    const ranked = sections.map(({ name, children }) => ({
        name,
        children: children.map((item) => {
            const i18nTitle = translate(item.title);
            return { ...item, i18nTitle, score: rank(item, i18nTitle, term) };
        }).filter(item => Number.isFinite(item.score)).sort((a, b) => a.score - b.score),
    })).filter(section => section.children.length).sort((a, b) => a.children[0].score - b.children[0].score);

    if (ranked[0]?.children[0].score !== 0)
        return ranked;
    return ranked.map(({ name, children }) => ({
        name,
        children: children.filter(item => item.score === 0),
    })).filter(section => section.children.length);
}
