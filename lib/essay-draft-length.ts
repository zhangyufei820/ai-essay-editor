/** Count the published draft, never the source essay, critique, title or exercises. */
export type EssayLengthGoal = { min: number; max: number; label: string }

function chineseNumber(text: string) {
  const digits = '零一二三四五六七八九'
  const units: Record<string, number> = { 千: 1000, 百: 100, 十: 10 }
  let value = 0
  let digit = 0
  for (const char of text.replace(/两/g, '二')) {
    if (units[char]) {
      value += (digit || 1) * units[char]
      digit = 0
    } else digit = digits.indexOf(char)
  }
  return String(value + digit)
}

/** A number describing the *original* (e.g. “把200字的文章扩写到650字”) is not a target. */
export function parseEssayLengthGoal(query: string): EssayLengthGoal | null {
  const text = query.normalize('NFKC').replace(/[ \t]+/g, '').replace(/个字/g, '字')
    .replace(/[零一二三四五六七八九十百千两]{2,10}(?=字)/g, chineseNumber)
  let goal: EssayLengthGoal | null = null
  for (const match of text.matchAll(/(?<!\d)(\d{2,5})(?:字?[-—~至到](\d{2,5}))?字(?!符|体|词|典)/g)) {
    const n = Number(match[1])
    const start = match.index!
    const before = text.slice(Math.max(0, start - 32), start).split(/[。!?;\n]/).pop() || ''
    const after = text.slice(start + match[0].length, start + match[0].length + 24)
    if (!n || /(?:原文|原稿|原来|只有|已有|现在有|本来有|已写|写了|增加|补充|再写|删去|删掉|减少|多写|少写)(?:是|有|共|大约|约)?$/.test(before)) continue
    if (/^(?:左右)?的?(?:文章|原文|作文|原稿|短文).{0,6}(?:扩写|改写|改为|压缩|润色|扩到)/.test(after)) continue
    const lower = /(?:不少于|不得少于|不低于|最少|至少|不小于)$/.test(before) || /^(?:以上|起)/.test(after)
    const upper = /(?:不(?:得|要|能|可)?超过|不多于|最多|限于|上限为?|不高于)$/.test(before) || /^(?:以内|以下|之内|内)/.test(after)
    const approx = /(?:大?约|大概|接近|差不多)$/.test(before) || /^(?:左右|上下|前后)/.test(after)
    const explicit = /(?:扩写|扩到|扩至|扩成|改写|改到|写到|写成|改成|扩充|缩写|压缩|精简|字数|控制|限定|要求|目标|保持|达到|润色到|正好|恰好|严格|刚好)[^,]{0,10}$/.test(before)
    const standalone = /^(?:请)?(?:写一篇|写|要|约|大约)?$/.test(before)
    if (!explicit && !standalone && !lower && !upper && !/(?:作文|文章|正文|全文|成稿|定稿|修改后|润色后|扩写后|请写|改为|扩展到)(?:为|到|约|大约|:)?$/.test(before)) continue
    if (match[2]) {
      const max = Number(match[2])
      if (max >= n) goal = { min: n, max, label: `${n}～${max} 字` }
    } else if (lower) goal = { min: n, max: Infinity, label: `不少于 ${n} 字` }
    else if (upper) goal = { min: 0, max: n, label: `不超过 ${n} 字` }
    else if (approx) {
      const tolerance = Math.round(n * 0.03)
      goal = { min: n - tolerance, max: n + tolerance, label: `${n - tolerance}～${n + tolerance} 字` }
    } else goal = { min: n, max: n, label: `恰好 ${n} 字` }
  }
  return goal
}

/** Clipboard and counter must use the same visible text. Keep paragraph breaks. */
export function plainEssayBody(body: string) {
  return body.replace(/^[ \t]*>[ \t]?/gm, '').replace(/[*_`\u200b-\u200d\ufeff]/gu, '').trim()
}

export function countEssayBody(body: string) {
  return Array.from(plainEssayBody(body).replace(/\s/gu, '')).length
}

export function distanceToGoal(length: number, goal: EssayLengthGoal) {
  return Math.max(0, goal.min - length, length - goal.max)
}

const draftHeading = /(?:全文(?:深度)?润色(?:示范|稿)?|润色(?:后)?全文|最终润色|修改后定稿|最终定稿|升格范文|扩写(?:后(?:的)?全文|稿)|润色示范|修改后的?作文|修改后的?全文|终稿)$/
const countLabel = /^(?:字数终检|(?:字数统计|全文字数|正文字数|全篇共|全文共|总字数)(?:[:：]|约|共|计|\d|$))/
const unknownCount = '**【字数终检】**：未能确认完整正文，无法核实字数。'

function labelOf(line: string) {
  return line.replace(/[\s*#_`【】\[\]（）()]/g, '').replace(/^[-•>]+/, '')
}

/** Find an unambiguous full-essay section. Never rewrite a partial example or the whole report. */
export function inspectEssayDraft(report: string, goal: EssayLengthGoal | null) {
  const lines = report.split(/\r?\n/)
  const labels = lines.map(labelOf)
  const headings: number[] = []
  const claims: number[] = []
  for (const [i, label] of labels.entries()) {
    if (countLabel.test(label) && !/^字数统计[:：]?(?:原文|原稿)/.test(label)) claims.push(i)
    if (label.length < 60 && draftHeading.test(label.replace(/[:：]$/, '')) && !/局部|片段|段落/.test(label)) headings.push(i)
  }
  const unverified = () => {
    if (!claims.some(i => !headings.length || i > headings[0])) return { report: goal ? `${report.trimEnd()}\n\n${unknownCount}` : report, draft: null }
    for (const i of claims) {
      if (!headings.length || i > headings[0] || labels[i].startsWith('字数终检')) lines[i] = unknownCount
    }
    return { report: lines.join('\n'), draft: null }
  }
  if (headings.length !== 1) return unverified()
  const heading = headings[0]
  // Earlier counts can refer to the source essay (not the model’s rewrite).
  const finalClaims = claims.filter(i => i > heading)
  let start = heading + 1
  while (start < lines.length && (!lines[start].trim() || /^(?:重写策略|润色策略|改写策略|写作策略|修改说明)[:：]/.test(labels[start]))) start++
  // The published template places a bold title after the optional strategy line.
  const title = lines[start]?.trim() || ''
  if (/^(?:标题|题目|作文题目)[:：]/.test(labels[start]) || /^(?:\*\*[^*]{1,48}\*\*|《[^》]{1,48}》|#{1,6}\s+.{1,48})$/.test(title)) start++
  while (start < lines.length && !lines[start].trim()) start++
  let end = start
  while (end < lines.length && !countLabel.test(labels[end]) && !/^\s*(?:#{1,6}\s|[-*_]{3,}\s*$)/.test(lines[end])
    && !/^(?:点评|总评|评语|修改建议|刻意练习|课后练习|举一反三|今日训练|导师示范|原文)[:：]/.test(labels[end])) end++
  const hasClaim = finalClaims.includes(end)
  const body = lines.slice(start, end).join('\n').trim()
  if (!body || labels[end]?.includes('无法核实字数') || (finalClaims.length && !hasClaim) || finalClaims.length > 1 || /(?:```|<[^>]+>|\]\(|^\s*\|)/m.test(body)) return unverified()
  if (labels[heading].replace(/[:：]$/, '').endsWith('润色示范') && !labels[heading].includes('全文') && !hasClaim) return unverified()
  const count = countEssayBody(body)
  const render = (text: string) => {
    const actual = countEssayBody(text)
    const warning = goal && distanceToGoal(actual, goal) ? `未满足字数要求（${goal.label}）。` : ''
    const check = `**【字数终检】**：正文实测 ${actual} 字（含标点，不计标题和空格）。${warning}`
    return [...lines.slice(0, start), text, '', check, ...lines.slice(end + Number(hasClaim))].join('\n')
  }
  return { report: render(body), draft: { body, count, render } }
}
