// Syllable boundaries give both full spellings and initials without guessing
// pronunciations for polyphonic words or searching the document itself.
const readings: Record<string, string[]> = {
    'paragraph': ['pu tong duan luo', 'duan luo', 'zheng wen', 'wen ben'],
    'thematic-break': ['shui ping fen ge xian', 'fen ge xian', 'shui ping xian'],
    'frontmatter': ['ding bu xin xi kuai', 'qian zhi yuan shu ju', 'yuan shu ju', 'wen dang tou'],
    'table': ['biao ge'],
    'math-block': ['shu xue gong shi', 'gong shi', 'gong shi kuai', 'kuai ji gong shi', 'shu xue kuai'],
    'html-block': ['html kuai'],
    'code-block': ['dai ma kuai', 'dai ma', 'dai ma duan'],
    'block-quote': ['yin yong', 'yin yong kuai', 'yin wen'],
    'order-list': ['you xu lie biao', 'bian hao lie biao', 'shu zi lie biao', 'lie biao'],
    'bullet-list': ['wu xu lie biao', 'xiang mu fu hao', 'lie biao'],
    'task-list': ['ren wu lie biao', 'dai ban', 'dai ban shi xiang', 'fu xuan kuang', 'qing dan', 'lie biao'],
    'diagram vega-lite': ['vega tu', 'tu biao'],
    'diagram mermaid': ['tu biao'],
    'diagram plantuml': ['tu biao'],
    'diagram flowchart': ['liu cheng tu', 'tu biao'],
    'diagram sequence': ['shi xu tu', 'xu lie tu', 'tu biao'],
    'github-alert NOTE': ['zhu shi', 'bei zhu'],
    'github-alert TIP': ['ji qiao', 'ti shi'],
    'github-alert IMPORTANT': ['zhong yao'],
    'github-alert WARNING': ['jing gao'],
    'github-alert CAUTION': ['xiao xin', 'zhu yi'],
    'link': ['chao lian jie', 'lian jie', 'wang zhi'],
    'image': ['tu pian', 'tu xiang', 'cha tu', 'zhao pian'],
    'strong': ['jia cu', 'cu ti'],
    'em': ['xie ti'],
    'u': ['xia hua xian'],
    'del': ['shan chu xian', 'hua diao'],
    'mark': ['gao liang', 'biao ji', 'ying guang bi'],
    'sup': ['shang biao', 'shang jiao biao'],
    'sub': ['xia biao', 'xia jiao biao'],
    'inline_code': ['hang nei dai ma', 'xing nei dai ma', 'nei lian dai ma', 'dai ma pian duan'],
    'inline_math': ['hang nei shu xue gong shi', 'hang nei gong shi', 'xing nei gong shi', 'nei lian gong shi', 'gong shi'],
    'hard-break': ['qiang zhi huan hang', 'huan hang'],
    'kbd': ['jian pan an jian', 'an jian', 'jian pan'],
    'emoji': ['biao qing fu hao', 'biao qing'],
    'auto-link': ['zi dong lian jie', 'you xiang', 'you jian di zhi'],
    'anchor-link': ['mao dian lian jie', 'mao dian', 'biao ti lian jie', 'ye nei lian jie', 'wen dang nei lian jie'],
    'multiline-quote': ['duo hang yin yong', 'duo hang yin yong kuai'],
    'alpha-list': ['zi mu lie biao', 'zi mu bian hao', 'lie biao'],
    'roman-list': ['luo ma shu zi lie biao', 'luo ma lie biao', 'luo ma shu zi', 'lie biao'],
    'auto-list': ['zi dong bian hao', 'zi dong bian hao lie biao', 'lie biao'],
    'reference-link': ['yin yong shi lian jie', 'yin yong lian jie'],
    'reference-image': ['yin yong shi tu pian', 'yin yong tu pian'],
    'link-definition': ['lian jie ding yi', 'yin yong ding yi'],
    'footnote': ['jiao zhu yin yong', 'jiao zhu'],
    'footnote-definition': ['jiao zhu ding yi'],
    'diff-add': ['hang nei xin zeng', 'xin zeng', 'hang nei cha yi'],
    'diff-del': ['hang nei shan chu', 'yi chu', 'hang nei cha yi'],
    'toc': ['dao chu mu lu', 'mu lu', 'wen dang mu lu'],
};

for (const [index, number] of ['yi', 'er', 'san', 'si', 'wu', 'liu'].entries()) {
    const level = index + 1;
    readings[`atx-heading ${level}`] = [`biao ti ${level}`, `${number} ji biao ti`, `${level} ji biao ti`, 'biao ti'];
}

export const pinyin = new Map(Object.entries(readings).map(([label, phrases]) => [
    label,
    phrases.flatMap((phrase) => {
        const syllables = phrase.split(' ');
        return [syllables.join(''), syllables.map(word => word[0]).join('')];
    }),
]));
