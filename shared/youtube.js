// Only the video identifier and a time offset may cross the download boundary.
// Never pass the pasted URL, its tracking parameters or a playlist to yt-dlp.
const link =
  /(?<![\w./@-])(?:https?:\/\/)?(?:(?:(?:www|music|m)\.)?youtube\.com|(?:www\.)?youtu\.be|(?:www\.)?youtube-nocookie\.com)\/[^\s<>"'()[\]{}\u200e\u200f]*/gi
function seconds(text) {
  if (!text) return 0
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i.exec(text)
  if (!parts) return 0
  return Number(parts[1] || 0) * 3600 + Number(parts[2] || 0) * 60 + Number(parts[3] || 0)
}

export function youtubeReference(text) {
  let video, error
  const prompt = String(text || '')
    .replace(link, (token) => {
      const raw = token.replace(/[.,!?:;…]+$/, '')
      const url = new URL(/^https?:/i.test(raw) ? raw : 'https://' + raw)
      const path = url.pathname.replace(/\/$/, '')
      const id = /^(www\.)?youtu\.be$/.test(url.hostname)
        ? path.slice(1)
        : path === '/watch'
          ? url.searchParams.get('v')
          : /^\/(?:shorts|embed|live|v)\/([^/]+)$/.exec(path)?.[1]
      const start = seconds(
        url.searchParams.get('t') ||
          url.searchParams.get('start') ||
          new URLSearchParams(url.hash.slice(1)).get('t')
      )
      if (!id || !/^[\w-]{11}$/.test(id) || raw.includes('\\') || start > 86400)
        error = 'הדביקו קישור ישיר לסרטון YouTube או ל־Shorts'
      else if (video && (video.id !== id || video.start !== start)) error = 'צרפו סרטון אחד בכל בקשה'
      else video = { id, start, shorts: path.startsWith('/shorts/') }
      return ''
    })
    .replace(/\[([^\]]*)\]\(\s*\)/g, '$1')
    .replace(/\(\s*\)|<\s*>/g, '')
    .trim()
  return error ? { error, prompt } : video ? { ...video, prompt } : null
}

export function videoTime(s) {
  return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0')
}
