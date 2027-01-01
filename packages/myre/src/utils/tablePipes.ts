// GFM treats a pipe after an odd run of backslashes as cell content.
// Marked removes exactly the final escaping slash when reading that cell.
export function isTableSeparator(text: string, index: number) {
    let start = index;
    while (start > 0 && text[start - 1] === '\\')
        start--;
    return (index - start) % 2 === 0;
}

export function escapeTablePipes(text: string) {
    return text.replace(/\|/g, (_, index: number) => isTableSeparator(text, index) ? '\\|' : '|');
}

// Promoting a row to the header makes all its extra fields visible as
// one cell. Preserve internal separators and remove only an outer border.
export function visibleTableTail(raw: string) {
    const tail = raw.trimEnd();
    const body = tail.endsWith('|') && isTableSeparator(tail, tail.length - 1) ? tail.slice(0, -1) : tail;
    return body.replace(/\\\|/g, (match, index: number) => isTableSeparator(body, index + 1) ? match : '|').trim();
}
