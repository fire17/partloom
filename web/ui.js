import { hosted, remote } from './link.js'
import { cached } from './cache.js'
import {
  Box,
  LayoutGrid,
  MessagesSquare,
  Layers,
  Upload,
  CircleHelp,
  Pencil,
  Maximize,
  ChevronDown,
  Plus,
  Minus,
  Scan,
  Grid3x3,
  Pentagon,
  Sparkles,
  Paperclip,
  Images,
  ArrowUp,
  ArrowLeft,
  SlidersHorizontal,
  RotateCcw,
  Disc3,
  Printer,
  Send,
  Download,
  Search,
  CircleDot,
  X,
  Check,
  ArrowUpLeft,
  Trash2,
  Reply,
  Car,
  ChevronLeft,
  Library,
  Play,
  Pause,
  ChevronRight,
  RefreshCw,
  Orbit,
  Eye,
  EyeOff,
  Blend,
  ScanLine,
  Minimize,
  Hand,
  MoveVertical,
  ArrowLeftRight,
  SquareDashed,
  Ruler,
} from 'lucide'
const icons = {
  Box,
  LayoutGrid,
  MessagesSquare,
  Layers,
  Upload,
  CircleHelp,
  Pencil,
  Maximize,
  ChevronDown,
  Plus,
  Minus,
  Scan,
  Grid3x3,
  Pentagon,
  Sparkles,
  Paperclip,
  Images,
  ArrowUp,
  ArrowLeft,
  SlidersHorizontal,
  RotateCcw,
  Disc3,
  Printer,
  Send,
  Download,
  Search,
  CircleDot,
  X,
  Check,
  ArrowUpLeft,
  Trash2,
  Reply,
  Car,
  ChevronLeft,
  Library,
  Play,
  Pause,
  ChevronRight,
  RefreshCw,
  Orbit,
  Eye,
  EyeOff,
  Blend,
  ScanLine,
  Minimize,
  Hand,
  MoveVertical,
  ArrowLeftRight,
  SquareDashed,
  Ruler,
}
export const $ = (selector) => document.querySelector(selector)
export const $$ = (selector) => [...document.querySelectorAll(selector)]
export const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s]
  )
export function icon(name) {
  const children = icons[name]
    .map(
      ([tag, attrs]) =>
        '<' +
        tag +
        ' ' +
        Object.entries(attrs)
          .map(([k, v]) => k + '="' + v + '"')
          .join(' ') +
        '/>'
    )
    .join('')
  return (
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    children +
    '</svg>'
  )
}
export const mm = (size) => size.map((v) => Number(v.toFixed(2))).join(' × ') + ' mm'
let timer
export function toast(message) {
  clearTimeout(timer)
  $('#toast').textContent = message
  $('#toast').hidden = false
  timer = setTimeout(() => ($('#toast').hidden = true), 4400)
}
export function modal(title, content, locked = false) {
  $('#dialogTitle').textContent = title
  $('#dialogBody').innerHTML = content
  $('#close').hidden = locked
  $('#dialog').oncancel = (e) => {
    if (locked) e.preventDefault()
  }
  $('#dialog').showModal()
}
export const close = () => $('#dialog').close()
export async function api(path, body, file = false) {
  if (!body) return cached(path, file, () => request(path, body, file))
  return request(path, body, file)
}
let snapshot, tag
async function request(path, body, file) {
  if (hosted) return remote(path, body, file)
  const r = await fetch(
    '/api/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'X-Partloom': '1' },
          body: body instanceof FormData ? body : JSON.stringify(body),
        }
      : path === 'state' && tag
        ? { headers: { 'If-None-Match': tag } }
        : {}
  )
  if (path === 'state' && r.status === 304 && snapshot) return snapshot
  if (!r.ok) {
    if (path === 'state') snapshot = tag = undefined
    const e = Error((await r.json().catch(() => null))?.error || 'אין חיבור לשרת')
    e.status = r.status
    throw e
  }
  if (path === 'state') {
    const state = await r.json()
    snapshot = state
    tag = r.headers.get('etag')
    return state
  }
  return file ? r.blob() : r.json()
}
export const link = (url, label) =>
  '<a href="' +
  esc(url) +
  '" rel="noopener noreferrer" target="_blank">' +
  esc(label) +
  icon('ArrowUpLeft') +
  '</a>'
