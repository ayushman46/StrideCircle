// What the oldest browsers the site supports do not have yet (docs/ARCHITECTURE.md, "Browsers"). Loaded before the app.

// Safari before 17, Chrome before 120, Firefox before 115.
if (typeof URL.canParse !== 'function') {
  URL.canParse = (address, base) => {
    try {
      return Boolean(new URL(address, base))
    } catch {
      return false
    }
  }
}
