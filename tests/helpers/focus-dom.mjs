// Minimal DOM capabilities for existing in-process React harnesses.
// Browser focus, inert and keyboard behavior are verified separately in Chrome.
export function installFocusDom(Element) {
  function matches(element, selector) {
    if (element.nodeType !== 1) return false
    if (selector.startsWith('.')) return element.className.split(/\s+/).includes(selector.slice(1))
    if (selector === '[role="dialog"]') return element.getAttribute('role') === 'dialog'
    if (selector === '[tabindex="0"]') return element.getAttribute('tabindex') === '0'
    if (selector === 'a[href]') return element.tagName === 'A' && element.hasAttribute('href')
    const control = /^(button|textarea|input|select):not\(:disabled\)$/.exec(selector)
    if (control) return element.tagName === control[1].toUpperCase() && !element.disabled
    throw new Error(`Unsupported test DOM selector: ${selector}`)
  }
  Element.prototype.querySelectorAll = function (selector) {
    const selectors = selector.split(',').map((value) => value.trim())
    const results = []
    const visit = (node) => {
      for (const child of node.childNodes ?? []) {
        if (selectors.some((value) => matches(child, value))) results.push(child)
        visit(child)
      }
    }
    visit(this)
    return results
  }
  Element.prototype.querySelector = function (selector) { return this.querySelectorAll(selector)[0] ?? null }
  Element.prototype.contains = function (node) {
    for (let current = node; current; current = current.parentNode) if (current === this) return true
    return false
  }
  Element.prototype.getClientRects = function () {
    for (let current = this; current?.nodeType === 1; current = current.parentNode) {
      if (current.hidden || current.hasAttribute('hidden') || current.style.display === 'none') return []
    }
    return [{}]
  }
  Element.prototype.focus = function () { this.ownerDocument.activeElement = this }
  Object.defineProperty(Element.prototype, 'isConnected', { get() {
    for (let current = this; current; current = current.parentNode) if (current.nodeType === 9) return true
    return false
  } })
}
