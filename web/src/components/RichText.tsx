import type { ReactNode } from 'react'

/** Bold is the only styling inside a line. Links and images stay as plain text on purpose. */
function inline(text: string): ReactNode[] {
  return text
    .split(/\*\*(.+?)\*\*/)
    .map((part, index) => (index % 2 ? <strong key={index}>{part}</strong> : part))
}

const BULLET = /^\s*[-*•]\s+/
const NUMBER = /^\s*(\d+)[.)]\s+/

/** Shows the assistant's reply: paragraphs, lists, and bold. Never any HTML. */
export function RichText({ text }: { text: string }) {
  const blocks: { kind: 'text' | 'bullets' | 'numbers'; lines: string[]; start?: number }[] = []
  let open = false
  for (const line of text.split('\n')) {
    if (!line.trim()) {
      open = false
      continue
    }
    const kind = BULLET.test(line) ? 'bullets' : NUMBER.test(line) ? 'numbers' : 'text'
    const plain = line
      .replace(BULLET, '')
      .replace(NUMBER, '')
      .replace(/^#+\s+/, '')
    const last = blocks.at(-1)
    // A blank line between items doesn't end a list.
    if (last?.kind === kind && (open || kind !== 'text')) last.lines.push(plain)
    else blocks.push({ kind, lines: [plain], start: Number(NUMBER.exec(line)?.[1] ?? 1) })
    open = true
  }
  return (
    <div className="space-y-3 leading-relaxed break-words">
      {blocks.map(({ kind, lines, start }, index) => {
        if (kind === 'text') {
          return (
            <p key={index} className="whitespace-pre-line">
              {inline(lines.join('\n'))}
            </p>
          )
        }
        const List = kind === 'bullets' ? 'ul' : 'ol'
        return (
          <List
            key={index}
            {...(kind === 'numbers' && { start })}
            className={`space-y-1 pl-5 marker:text-muted ${kind === 'bullets' ? 'list-disc' : 'list-decimal'}`}
          >
            {lines.map((line, at) => (
              <li key={at}>{inline(line)}</li>
            ))}
          </List>
        )
      })}
    </div>
  )
}
