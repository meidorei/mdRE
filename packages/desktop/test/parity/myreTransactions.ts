import { strict as assert } from 'node:assert'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { openBenchmarkFile, settle, until } from './editor'

export const blockEdges = [
  '# 样本', '', ' -    第一项📝', '', '     单独代码', '',
  '六格', '', ' -    第二项📝', '', '      项内段落', '',
  '> # 说明', '> 引文', '延续📝', '',
  '> foo', 'bar', '===', '',
  '小标题', '  ===   ', '',
  '| a | b |', ':-: | ---:', '短行', '| a\\|b | 乙 | 其余📝 | x\\|y |', '',
  '[指引]:', '<../我的 笔记.md>', '"标题📝"', '', '[指引]', '', '收尾', ''
].join('\n')

const reopen = async(page: Page, file: string, expected: string) => {
  await page.keyboard.press('Control+s')
  await until(page, 'save final transaction', s => !s.dirty && s.text === expected)
  assert.equal(readFileSync(file, 'utf8'), expected)
  await page.keyboard.press('Control+w')
  await until(page, 'close saved tab', s => !s.tabs.includes(file))
  await openBenchmarkFile(page, file)
  await until(page, 'reopen saved transaction', s => s.name === file && !s.dirty && s.text === expected)
}

export const exerciseBlockEdges = async(page: Page, dir: string, active: boolean, editSource: (page: Page) => Promise<void>) => {
  const file = join(dir, '缩进与不等宽表格.md')
  const check = async() => {
    const code = page.locator('.mu-editor .mu-code').filter({ hasText: '单独代码' })
    await code.waitFor()
    assert.equal(await code.evaluate(el => el.closest('li') === null), true)
    const item = page.locator('.mu-editor li').filter({ hasText: '第二项📝' })
    assert.deepEqual(await item.locator('.mu-paragraph-content').allInnerTexts(), ['第二项📝', '项内段落'])
    assert.equal(await page.locator('.mu-editor blockquote h1').count(), 1)
    assert.equal(await page.locator('.mu-editor blockquote .mu-paragraph-content').filter({ hasText: '延续📝' }).count(), 1)
    assert.equal(await page.locator('.mu-editor .mu-setext-heading').count(), 1)
    assert.deepEqual((await page.locator('.mu-editor .mu-table td').allInnerTexts()).map(t => t.trim()), ['a', 'b', '短行', '', 'a|b', '乙'])
    const link = page.locator('.mu-editor a.mu-reference-link').filter({ hasText: '指引' })
    assert.equal(decodeURI(await link.getAttribute('href') ?? ''), '../我的 笔记.md')
  }
  writeFileSync(file, blockEdges, { flag: 'wx' })
  const count = () => page.evaluate<number>(() => Reflect.get(window, '__myRECalls').edges)
  const initial = await count()
  await openBenchmarkFile(page, file)
  await until(page, 'open all new block edges', s => s.name === file && !s.dirty && s.text === blockEdges)
  await check()
  assert.equal((await count()) > initial, active)
  await page.locator('.mu-editor .mu-paragraph-content').filter({ hasText: '收尾' }).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(' 完成')
  const draft = blockEdges
    .replace(' -    第二项📝\n\n      项内段落', '- 第二项📝\n\n  项内段落')
    .replace('> # 说明\n> 引文\n延续📝', '> # 说明\n>\n> 引文\n> 延续📝')
    .replace('> foo\nbar', '> foo\n> bar')
    .replace('| a | b |\n:-: | ---:\n短行\n| a\\|b | 乙 |', '| a    | b   |\n|:----:| ---:|\n| 短行 |     |\n| a\\|b | 乙  |')
    .replace('收尾', '收尾 完成')
  await until(page, 'retain unrendered cells and whole definition', s => s.dirty && s.text === draft)
  await editSource(page)
  const expected = draft.replace('# 样本', '# 样本 复查')
  await until(page, 'flush source before returning to the table', s => s.dirty && s.text === expected)
  await reopen(page, file, expected)
  await check()
}

const paste = (anchor: Locator, content: string) =>
  anchor.evaluate((node, text) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', text)
    return !node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, content)

export const dragFirstBelowSecond = async(page: Page, paragraphs: Locator) => {
  const first = paragraphs.first()
  await first.hover({ position: { x: 12, y: 10 } })
  const source = await first.boundingBox()
  assert(source)
  // The inline opacity changes before the floating handle finishes sizing
  // and positioning. Wait for the actual hit target above this paragraph.
  await page.waitForFunction(({ y, height }) => {
    const wrapper = document.querySelector<HTMLElement>('.mu-front-button-wrapper')
    const button = wrapper?.querySelector('.mu-front-button')
    if (!wrapper || !button || Number(getComputedStyle(wrapper).opacity) !== 1) return false
    const rect = button.getBoundingClientRect()
    const center = rect.top + rect.height / 2
    return center >= y && center < y + height && button.contains(document.elementFromPoint(rect.left + rect.width / 2, center))
  }, source)
  const handle = page.locator('.mu-front-button')
  await handle.hover()
  assert(await handle.evaluate(node => document.hasFocus() && node.matches(':hover')), 'Drag handle lost focus or hover')
  await page.mouse.down()
  try {
    // A long press arms the handle. The last move places the insertion line.
    await page.locator('.mu-shadow').waitFor({ state: 'attached' })
    const target = await paragraphs.nth(1).boundingBox()
    assert(target)
    await page.mouse.move(target.x + 12, target.y + target.height * 0.8)
    await page.locator('.mu-line-ghost').waitFor({ state: 'visible' })
  } finally {
    await page.mouse.up()
  }
}

// Use the actual handle and clipboard entry. Check that undo and redo each
// produce their own complete plan, including the list tightness correction.
export const exerciseTreeTransactions = async(page: Page, dir: string, active: boolean) => {
  const file = join(dir, '块移动和列表粘贴.md')
  const raw = '首段📝\n\n次段\n\n- 甲📝乙\n- 尾\n'
  const moved = raw.replace('首段📝\n\n次段', '次段\n\n首段📝')
  const items = Array.from({ length: 48 }, (_, i) => '插入 ' + i)
  const after = moved.replace('甲📝乙\n-', '甲📝' + items.join('\n\n  ') + '乙\n\n-')
  writeFileSync(file, raw, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await until(page, 'load block move anchor', s => s.name === file && !s.dirty && s.text === raw)
  const trees = () => page.evaluate<number>(() => Reflect.get(window, '__myRECalls').trees)
  const initialTrees = await trees()
  let previous = initialTrees
  const paragraphs = page.locator('.mu-editor .mu-paragraph-content')
  const verify = async(step: string, text: string) => {
    await until(page, step, s => s.name === file && s.text === text && s.dirty === (text !== raw))
    assert.equal(await paragraphs.first().innerText(), text.split('\n')[0])
    assert.equal(await paragraphs.count(), text === after ? 3 + items.length : 4)
    assert.equal(await page.locator('.mu-editor .mu-tight-list').count(), Number(text !== after))
    const current = await trees()
    assert.equal(current > previous, active, 'Unexpected Rust tree planning during ' + step)
    previous = current
  }
  await dragFirstBelowSecond(page, paragraphs)
  await verify('drag first paragraph below second', moved)
  await page.keyboard.press('Control+z')
  await verify('undo drag', raw)
  await page.keyboard.press('Control+y')
  await verify('redo drag', moved)
  const anchor = paragraphs.nth(2)
  await anchor.click()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  await settle(page)
  const batches = () => page.evaluate<number>(() => Reflect.get(window, '__myRECalls').batches)
  const start = await batches()
  assert(await paste(anchor, items.join('\n\n')))
  await verify('paste inside list', after)
  assert.equal((await batches()) - start, Number(active))
  await page.keyboard.press('Control+z')
  await verify('undo list paste', moved)
  assert.equal((await batches()) - start, active ? 2 : 0)
  await page.keyboard.press('Control+y')
  await verify('redo list paste', after)
  assert.equal((await batches()) - start, active ? 3 : 0)
  await reopen(page, file, after)
  await paragraphs.nth(items.length + 2).waitFor()
  assert.equal(await paragraphs.nth(items.length + 1).innerText(), '插入 47乙')
  assert.equal(await page.locator('.mu-editor li').count(), 2)
  const inverses = () => page.evaluate<number>(() => Reflect.get(window, '__myRECalls').inverses)
  await paragraphs.nth(1).click()
  await page.keyboard.press('End')
  await settle(page)
  const initialInverses = await inverses()
  for (const key of ['Backspace', 'Control+z', 'Control+y', 'Control+z']) {
    const initial = await inverses()
    const saved = key === 'Control+z'
    const text = saved ? after : after.replace('首段📝', '首段')
    await page.keyboard.press(key)
    await until(page, 'restore Unicode history on ' + key, s => s.dirty !== saved && s.text === text)
    assert.equal((await inverses()) > initial, active, 'Unexpected Rust inverse during ' + key)
    assert.equal(readFileSync(file, 'utf8'), after)
  }
  console.log('PASS tree transactions', {
    active,
    trees: previous - initialTrees,
    batches: (await batches()) - start,
    inverses: (await inverses()) - initialInverses
  })
}

export const exerciseReplaceAll = async(page: Page, dir: string, active: boolean) => {
  const file = join(dir, '查找和全部替换.md')
  const lines = Array.from({ length: 96 }, (_, i) => i % 2 ? `旧词${i} 👩‍💻 旧词${i}` : `正文${i}`)
  const raw = lines.join('\n\n') + '\n'
  const expected = raw.replaceAll('旧词', '📝')
  writeFileSync(file, raw, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await until(page, 'load replacement document', s => s.name === file && !s.dirty && s.text === raw)
  const counts = () => page.evaluate(() => {
    const { textPreviews, textInverses } = Reflect.get(window, '__myRECalls')
    return { previews: Number(textPreviews), inverses: Number(textInverses) }
  })
  const before = await counts()
  await page.locator('.mu-editor .mu-paragraph-content').first().click()
  await page.keyboard.press('Control+r')
  const bar = page.locator('.search-bar')
  await bar.locator('.search input').fill('旧词')
  await bar.locator('.search-result').filter({ hasText: /\/\s*96$/ }).waitFor()
  await bar.locator('.replace .input-wrapper input').fill('📝')
  await bar.locator('.replace .button-group .button.right').click()
  await until(page, 'replace 96 occurrences in 48 paragraphs', s => s.dirty && s.text === expected)
  await page.keyboard.press('Escape')
  await bar.waitFor({ state: 'hidden' })
  const changed = await counts()
  assert.equal(changed.previews > before.previews, active)
  assert.equal(changed.inverses - before.inverses, Number(active))
  await page.keyboard.press('Control+z')
  await until(page, 'undo every replacement together', s => !s.dirty && s.text === raw)
  assert.equal((await counts()).inverses - before.inverses, 2 * Number(active))
  await page.keyboard.press('Control+y')
  await until(page, 'redo every replacement together', s => s.dirty && s.text === expected)
  assert.equal((await counts()).inverses - before.inverses, 3 * Number(active))
  assert.equal(readFileSync(file, 'utf8'), raw)
  await reopen(page, file, expected)
  assert.deepEqual(await page.locator('.mu-editor .mu-paragraph-content').allInnerTexts(), expected.trimEnd().split('\n\n'))
  console.log('PASS replace all', { active, ...await counts() })
}

// A trap here occurs after the sibling ranges have been returned, but
// before the edited anchor is ready. No provisional block may be committed.
export const exerciseParagraphRun = async(page: Page, dir: string, active: boolean, interrupt = false) => {
  const file = join(dir, interrupt ? '批量事务中断.md' : '批量事务.md')
  const raw = '甲📝乙\n\n尾\n'
  const content = Array.from({ length: 512 }, (_, i) => `段落 ${i}👩‍💻`).join('\n\n')
  const expected = `甲📝${content}乙\n\n尾\n`
  writeFileSync(file, raw, { flag: 'wx' })
  await openBenchmarkFile(page, file)
  await until(page, 'load paragraph run anchor', s => s.name === file && !s.dirty && s.text === raw)
  const anchor = page.locator('.mu-editor .mu-paragraph-content').first()
  await anchor.click()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  await settle(page)
  const counts = () => page.evaluate(() => {
    const { plans, candidates, aborted, batches } = Reflect.get(window, '__myRECalls')
    return { plans: Number(plans), candidates: Number(candidates), aborted: Number(aborted), batches: Number(batches) }
  })
  const before = await counts()
  if (interrupt) await page.evaluate(() => { Reflect.set(window, '__interruptTransaction', true) })
  assert(await paste(anchor, content))
  await until(page, 'commit one paragraph run', s => s.dirty && s.text === expected)
  const pasted = await counts()
  assert.equal(pasted.plans > before.plans, active)
  assert.equal(pasted.candidates > before.candidates, active && !interrupt)
  assert.equal(pasted.aborted - before.aborted, Number(interrupt))
  const expectedPlans = Number(active && !interrupt)
  assert.equal(pasted.batches - before.batches, expectedPlans)
  assert.equal(await page.locator('.mu-editor .mu-paragraph-content').count(), 513)
  await page.keyboard.press('Control+z')
  await until(page, 'undo the entire paragraph run', s => !s.dirty && s.text === raw)
  assert.equal((await counts()).batches - before.batches, expectedPlans * 2)
  await page.keyboard.press('Control+y')
  await until(page, 'redo the entire paragraph run', s => s.dirty && s.text === expected)
  assert.equal((await counts()).batches - before.batches, expectedPlans * 3)
  await reopen(page, file, expected)
  const paragraphs = page.locator('.mu-editor .mu-paragraph-content')
  await paragraphs.nth(512).waitFor()
  assert.equal(await paragraphs.count(), 513)
  assert.equal(await paragraphs.nth(511).innerText(), '段落 511👩‍💻乙')
  if (active && !interrupt) assert((await counts()).plans > pasted.plans, 'Replay did not plan a paragraph run')
  else assert.deepEqual(await counts(), pasted)
  console.log('PASS paragraph run', { active, interrupt, ...await counts() })
}
