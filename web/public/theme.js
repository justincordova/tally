// Runs before the first paint, so a saved theme or folded sidebar doesn't flash. The server's
// content security policy forbids inline scripts, which is why this is its own file.
try {
  const { dataset } = document.documentElement
  const theme = localStorage.getItem('tally-theme')
  if (theme === 'light' || theme === 'dark') {
    dataset.theme = theme
    for (const tag of document.querySelectorAll('meta[name="theme-color"]')) {
      tag.content = tag.dataset[theme]
    }
  }
  if (localStorage.getItem('tally-sidebar') === 'mini') dataset.sidebar = 'mini'
} catch {
  // Storage is blocked, so the defaults apply.
}
