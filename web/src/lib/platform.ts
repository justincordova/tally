/** Whether shortcuts use Cmd here rather than Ctrl. */
export const IS_MAC = /Mac|iP/.test(navigator.userAgent)

export const shortcutLabel = (key: string) => (IS_MAC ? `⌘${key}` : `Ctrl ${key}`)
