import { $, modal, close, toast } from './ui.js'

// Four-point, same-plane estimate. Always freeze the current video frame.
export function measure(element) {
  const w = element.naturalWidth || element.videoWidth,
    h = element.naturalHeight || element.videoHeight
  if (!w || !h || element.readyState < 2)
    return toast('המתינו לטעינה או הפעילו את הסרטון ועצרו בפריים הרצוי')
  element.pause?.()
  modal(
    'מדידה לפי סרגל',
    '<p>סמנו שתי נקודות על הסרגל ואז את שני קצות החלק. מדדו באותו מישור ובצילום ישר. זווית ועיוות עדשה עלולים לשנות את התוצאה.</p><div class="calibration">מרחק ידוע במ״מ <input id="reference" type="number" step="any" min="0.1" max="10000" value="50" aria-label="מרחק ידוע במילימטרים"></div><canvas id="measure"></canvas><p id="hint" aria-live="polite"></p><button class="outline" id="restart">סימון מחדש</button><button class="primary" id="copy" disabled>העתקת ההערכה</button>'
  )
  const c = $('#measure'),
    ctx = c.getContext('2d'),
    points = []
  const k = Math.min(1, 1600 / Math.max(w, h))
  c.width = w * k
  c.height = h * k
  ctx.drawImage(element, 0, 0, c.width, c.height)
  const frame = ctx.getImageData(0, 0, c.width, c.height)
  let answer = ''
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  function refresh() {
    ctx.putImageData(frame, 0, 0)
    const r = Math.max(c.width, c.height) / 95
    points.forEach(({ x, y }, i) => {
      ctx.strokeStyle = '#0a0b10'
      ctx.lineWidth = r * 0.35
      ctx.fillStyle = i < 2 ? '#ff944a' : '#60e1d1'
      if (i % 2) {
        ctx.beginPath()
        ctx.moveTo(points[i - 1].x, points[i - 1].y)
        ctx.lineTo(x, y)
        ctx.stroke()
        ctx.strokeStyle = ctx.fillStyle
        ctx.lineWidth = r * 0.24
        ctx.stroke()
      }
      ctx.beginPath()
      ctx.arc(x, y, r * 0.7, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    })
    answer = ''
    const n = points.length,
      ref = $('#reference')
    let hint = [
      'בחרו את נקודת ההתחלה בסרגל',
      'בחרו את נקודת הסיום בסרגל',
      'סמנו את תחילת החלק',
      'סמנו את סוף החלק',
    ][n]
    if (n === 4) {
      const base = distance(points[0], points[1]),
        span = distance(points[2], points[3])
      if (base < 2 || span < 1 || !ref.value || !ref.validity.valid)
        hint = 'בדקו את המרחק הידוע ואת נקודות המדידה'
      else
        hint = answer =
          'אומדן מהצילום בלבד · ' +
          ((span / base) * Number(ref.value)).toFixed(1) +
          ' מ״מ. יש לאמת במדידה פיזית.'
    }
    $('#hint').textContent = hint
    $('#copy').disabled = !answer
  }
  c.onclick = (e) => {
    if (points.length >= 4) return
    const box = c.getBoundingClientRect()
    points.push({
      x: ((e.clientX - box.left) * c.width) / box.width,
      y: ((e.clientY - box.top) * c.height) / box.height,
    })
    refresh()
  }
  $('#reference').oninput = refresh
  $('#restart').onclick = () => {
    points.length = 0
    refresh()
  }
  $('#copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(answer)
      close()
      toast('האומדן הועתק')
    } catch {
      $('#hint').textContent = answer + ' אפשר לסמן ולהעתיק את הטקסט.'
    }
  }
  refresh()
}
