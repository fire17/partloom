const key = 'partloom.kernel.v1'
export function linkedExample() {
  return /^#sculta=(gears|enclosure|screw|vase|handle)$/.exec(location.hash)?.[1]
}
export function preferredKernel() {
  try {
    return localStorage.getItem(key) === 'sculta' ? 'sculta' : 'classic'
  } catch {
    return 'classic'
  }
}
let selected = preferredKernel()
export function kernel() {
  return selected
}
export function chooseKernel(value = preferredKernel()) {
  selected = value === 'sculta' ? 'sculta' : 'classic'
  const on = selected === 'sculta'
  for (const button of document.querySelectorAll('[data-kernel-switch]')) {
    button.setAttribute('aria-checked', String(on))
    button.title = on ? 'עם Sculta · לחצו לחזרה ל־Partloom הרגיל' : 'Partloom רגיל · לחצו לשילוב Sculta'
  }
}
export function initKernel() {
  chooseKernel()
  for (const button of document.querySelectorAll('[data-kernel-switch]')) {
    button.onclick = () => {
      chooseKernel(selected === 'sculta' ? 'classic' : 'sculta')
      try {
        localStorage.setItem(key, selected)
      } catch {}
      window.dispatchEvent(new Event('kernel-change'))
    }
  }
}
// Raw Pipe blocks stay editable in the ordinary portable project format.
// JSON string encoding keeps arbitrary Pipe text out of the JavaScript grammar.
const prefix = '// Sculta-Pipe\nadd(sculta('
export function pipeBlock(text) {
  return { label: 'Sculta-Pipe', code: prefix + JSON.stringify(text) + '))' }
}
export function pipeText(block) {
  if (!block.code.startsWith(prefix) || !block.code.endsWith('))')) return
  try {
    const text = JSON.parse(block.code.slice(prefix.length, -2))
    if (typeof text === 'string') return text
  } catch {}
}
