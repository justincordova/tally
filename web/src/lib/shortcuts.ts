/** The review shortcuts, short enough for the hint above the list and in full for Settings. */
export const REVIEW_SHORTCUTS = [
  { key: '↑ ↓', hint: 'Move', action: 'Previous or next transaction (or K and J)' },
  { key: 'Enter', hint: 'Mark reviewed', action: 'Mark reviewed' },
  { key: 'C', hint: 'Change category', action: 'Change category' },
  // The notice that offers this names its own key.
  { key: 'A', hint: null, action: 'Always use the category you just chose' },
  { key: 'X', hint: 'Exclude', action: 'Exclude from totals' },
  { key: 'O', hint: 'Open details', action: 'Open details' },
  { key: 'U', hint: 'Undo', action: 'Undo the last review' },
]
