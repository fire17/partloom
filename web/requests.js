import {hosted} from './link.js'
import { $, $$, esc, icon, api, toast, modal, close, mm } from './ui.js'
import { measure } from './measure.js'
import { modelById } from '../shared/models.js'
const time = (t) =>
  '<time>' + new Date(t).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) + '</time>'
const status = {
  queued: 'ממתין לגשר',
  sending: 'בהעברה למחשב',
  delivered: 'נמסר למחשב לחיתוך',
  cancelled: 'בוטל',
}
const blank = (glyph, title, text) =>
  '<div class="empty">' + icon(glyph) + '<h2>' + title + '</h2><p>' + text + '</p></div>'
const waitFor = (el, event) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('לא ניתן לקרוא את הסרטון')), 8000)
    el['on' + event] = () => {
      clearTimeout(timer)
      resolve()
    }
    el.onerror = () => {
      clearTimeout(timer)
      reject(Error('פורמט וידאו לא נתמך'))
    }
  })
async function frames(file, form) {
  const el = document.createElement('video'),
    c = document.createElement('canvas')
  el.muted = true
  el.playsInline = true
  el.preload = 'auto'
  try {
    const ready = waitFor(el, 'loadeddata')
    el.src = URL.createObjectURL(file)
    await ready
    const scale = Math.min(1, 1100 / Math.max(el.videoWidth, el.videoHeight))
    c.width = el.videoWidth * scale
    c.height = el.videoHeight * scale
    for (const f of [0.1, 0.4, 0.65, 0.9]) {
      const seek = waitFor(el, 'seeked')
      el.currentTime = el.duration * f
      await seek
      c.getContext('2d').drawImage(el, 0, 0, c.width, c.height)
      form.append(
        'frame',
        await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.85)),
        'frame.jpg'
      )
    }
  } finally {
    URL.revokeObjectURL(el.src)
    el.removeAttribute('src')
    el.load()
  }
}
export function initRequests(navigate, page, current, open, openFile) {
  let ai = false,
    last,
    events,
    media,
    version = 0
  function showJobs(jobs) {
    $('#jobs').innerHTML =
      jobs
        .map(
          (j) =>
            '<div class="entry"><div><h3>' +
            esc(j.name) +
            '</h3><p dir="ltr">' +
            mm(j.size) +
            ' · ' +
            esc(j.material) +
            '</p>' +
            time(j.created) +
            '</div><div class="buttons"><strong>' +
            status[j.status] +
            '</strong>' +
            (j.status !== 'cancelled'
              ? '<a class="outline" href="/api/jobs/' +
                j.id +
                '/file" download>' +
                icon('Download') +
                ' STL</a>'
              : '') +
            (j.status === 'queued'
              ? '<button class="outline" data-cancel="' + j.id + '">ביטול</button>'
              : '') +
            '</div></div>'
        )
        .join('') ||
      blank('Layers', 'התור ריק', 'פתחו מודל בסטודיו והוסיפו אותו לתור אחרי בדיקת המידות.')
    $$('[data-cancel]').forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            await api('jobs/' + b.dataset.cancel + '/cancel', {})
            await sync()
          } catch (e) {
            toast(e.message)
          }
        })
    )
  }
  function showMessages(messages) {
    $('#messages').innerHTML =
      messages
        .map((m, i) => {
          const type = m.mime?.startsWith('image/') ? 'img' : 'video',
            model = m.draft && modelById(m.draft.id)
          return (
            '<article class="message">' +
            time(m.created) +
            '<p class="question">' +
            esc(m.body || 'קובץ לבדיקה') +
            '</p>' +
            (m.mime
              ? '<' +
                type +
                ' src="/api/messages/' +
                m.id +
                '/media" ' +
                (type === 'img'
                  ? 'alt="תמונת ייחוס" loading="lazy">'
                  : 'controls playsinline preload="none"></video>')
              : '') +
            (m.reply ? '<p>' + esc(m.reply) + '</p>' : '') +
            (model
              ? '<p>טיוטה לפי תבנית · ' + model.name + ' · יש לבדוק את כל המידות</p>'
              : m.hasFile
                ? ''
                : '<p>טרם צורף מודל</p>') +
            '<div class="buttons">' +
            (m.mime ? '<button class="outline" data-measure="' + i + '">מדידה לפי סרגל</button>' : '') +
            (m.hasFile
              ? '<button class="primary" data-result="' +
                m.id +
                '">תצוגת STL</button><a class="outline" href="/api/messages/' +
                m.id +
                '/result" download>הורדת הקובץ</a>'
              : '') +
            (model ? '<button class="primary" data-open="' + i + '">פתיחה בסטודיו</button>' : '') +
            '<button class="outline" data-reply="' +
            m.id +
            '">' +
            icon('Reply') +
            'תגובה</button><button class="square" aria-label="מחיקת הבקשה" data-delete="' +
            m.id +
            '">' +
            icon('Trash2') +
            '</button></div></article>'
          )
        })
        .join('') ||
      blank(
        'MessagesSquare',
        'כאן יופיעו בקשות העיצוב',
        'כתבו בסטודיו מה ליצור. אפשר לצרף תמונה או סרטון של החלק ליד סרגל.'
      )
    $$('[data-measure]').forEach(
      (b) => (b.onclick = () => measure(b.closest('.message').querySelector('img,video')))
    )
    $$('[data-result]').forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            const blob = await api('messages/' + b.dataset.result + '/result', null, true)
            openFile(new File([blob], 'design.stl'))
          } catch (e) {
            toast(e.message)
          }
        })
    )
    $$('[data-open]').forEach((b) => (b.onclick = () => open(messages[b.dataset.open].draft)))
    $$('[data-reply]').forEach(
      (b) =>
        (b.onclick = () => {
          const draft = current()
          modal(
            'עדכון תגובה',
            '<form id="response"><textarea class="editor" placeholder="התגובה האחרונה תופיע לכל הסדנה" required maxlength="2500"></textarea>' +
              (draft
                ? '<label><input id="include" type="checkbox">צירוף הטיוטה הפתוחה בסטודיו · ' +
                  esc(modelById(draft.id).name) +
                  '</label>'
                : '') +
              '<label>צירוף STL<input id="responseFile" type="file" accept=".stl"></label><button class="primary">שמירת תגובה</button></form>'
          )
          $('#response').onsubmit = async (e) => {
            e.preventDefault()
            try {
              const reply = $('#response textarea').value,
                file = $('#responseFile').files[0]
              if (file) {
                const f = new FormData()
                f.set('file', file)
                f.set('reply', reply)
                await api('messages/' + b.dataset.reply + '/result', f)
              } else
                await api('messages/' + b.dataset.reply + '/reply', {
                  reply,
                  draft: $('#include')?.checked ? draft : null,
                })
              close()
              await sync()
            } catch (err) {
              close()
              toast(err.message)
            }
          }
        })
    )
    $$('[data-delete]').forEach(
      (b) =>
        (b.onclick = () => {
          modal(
            'מחיקת בקשה',
            '<p>הבקשה, התגובה והקובץ המצורף יוסרו מכל המכשירים בסדנה.</p><button id="remove" class="primary">מחיקה</button>'
          )
          $('#remove').onclick = async () => {
            close()
            try {
              await api('messages/' + b.dataset.delete + '/remove', {})
              await sync()
            } catch (e) {
              toast(e.message)
            }
          }
        })
    )
  }
  async function sync() {
    const id = ++version
    try {
      const s = await api('state')
      if (id !== version) return
      ai = s.ai
      if (!events && !hosted) {
        events = new EventSource('/api/events')
        events.onmessage = sync
        events.onopen = sync
      }
      $$('.connection').forEach((el) => {
        el.textContent = s.offline ? 'מצב מקומי' : s.bridge ? 'גשר מחובר' : 'גשר מנותק'
        el.classList.toggle('online', s.bridge)
      })
      const msg = JSON.stringify(s.messages),
        jobs = JSON.stringify(s.jobs)
      if (msg !== last?.msg) {
        if (last && page() !== 'requests') $('#unread').hidden = !s.messages.length
        if (
          last &&
          document.hidden &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          try {
            new Notification('Partloom', { body: 'עדכון בבקשות העיצוב' })
          } catch {}
        }
        showMessages(s.messages)
      }
      if (jobs !== last?.jobs) showJobs(s.jobs)
      last = { msg, jobs }
    } catch (e) {
      if (e.status === 401) {
        if ($('#dialog').open) return
        modal(
          'כניסה לסדנה',
          '<form id="login"><p>הזינו את מפתח הסדנה מהמחשב המארח.</p><input class="editor" type="password" required autocomplete="current-password" aria-label="מפתח הסדנה"><p id="loginError"></p><button class="primary">כניסה</button></form>',
          true
        )
        $('#login').onsubmit = async (e) => {
          e.preventDefault()
          try {
            await api('login', { key: $('#login input').value.trim() })
            close()
            sync()
          } catch (err) {
            $('#loginError').textContent = err.message
          }
        }
      } else
        $$('.connection').forEach((el) => {
          el.textContent = 'אין חיבור לשרת'
          el.classList.remove('online')
        })
    }
  }
  function attach(file) {
    if (file?.size > 40 * 1024 ** 2) return toast('גודל הקובץ המרבי הוא 40MB')
    media = file
    $('#media').value = ''
    $('#attachment').hidden = !file
    if (file) {
      $('#attachment').innerHTML =
        esc(file.name) + ' <button type="button" aria-label="הסרת הקובץ">' + icon('X') + '</button>'
      $('#attachment button').onclick = () => attach(null)
    }
  }
  $('#attach').onclick = () => $('#media').click()
  $('#media').onchange = (e) => attach(e.target.files[0])
  async function submit(useAI) {
    const form = new FormData(),
      body = $('#idea').value.trim(),
      file = media
    form.set('body', body)
    if (file) form.set('media', file)
    $('.send').disabled = true
    try {
      if (useAI) {
        form.set('ai', 'yes')
        if (file?.type.startsWith('video/')) await frames(file, form)
      }
      const { draft } = await api('messages', form)
      $('#idea').value = ''
      attach(null)
      await sync()
      if (draft && !useAI && !file) {
        open(draft)
        toast('נפתחה טיוטה לפי תבנית. בדקו את המידות.')
      } else {
        navigate('requests')
        toast('הבקשה נשמרה בסדנה')
      }
    } catch (e) {
      toast(e.message)
    } finally {
      $('.send').disabled = false
    }
  }
  $('#composer').onsubmit = (e) => {
    e.preventDefault()
    if (!$('#idea').value.trim() && !media) {
      toast('כתבו מה ליצור או צרפו קובץ')
      return
    }
    if (!ai) return submit(false)
    modal(
      'אופן הטיפול בבקשה',
      '<p>אפשר לשמור בסדנה בלבד או לשלוח לניתוח ב־OpenAI. ניתוח חיצוני כרוך בעלות וכולל את הטקסט ואת התמונה או ארבעה פריימים מהסרטון.</p><button id="local" class="primary">שמירה בסדנה בלבד</button><button id="ai" class="plain">שליחה לניתוח חיצוני</button>'
    )
    $('#local').onclick = () => {
      close()
      submit(false)
    }
    $('#ai').onclick = () => {
      close()
      submit(true)
    }
  }
  if ('Notification' in window && Notification.permission === 'default') {
    const button = document.createElement('button')
    button.className = 'outline'
    button.textContent = 'התראות כשהאתר פתוח'
    button.onclick = async () => {
      const result = await Notification.requestPermission()
      button.remove()
      toast(result === 'granted' ? 'התראות הופעלו' : 'התראות אינן פעילות')
    }
    $('#requests>p').after(button)
  }
  sync()
  setInterval(() => {
    if (!document.hidden) sync()
  }, 15000)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) sync()
  })
  return { sync }
}
