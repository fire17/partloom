import { $, esc, api, toast, modal, close, mm } from './ui.js'
import { hosted, linked, forget, member } from './link.js'

export function setupLink(sync) {
  let state,
    initialized = false,
    priorPending = new Set(),
    lastRoom
  const button = $('#link'),
    mode = $('#mode')
  function hint() {
    $('#conversation').hidden =
      $('#modeBox').hidden || !['design', 'medium', 'max', 'thread'].includes(mode.value)
    const thread = mode.value === 'thread'
    $('#conversation').classList.toggle('private', thread)
    $('#findRefs').hidden = $('#attach').hidden = thread
    if (!$('#modeBox').hidden && matchMedia('(max-width: 860px)').matches) {
      $('#idea').placeholder = thread ? 'כתבו הודעה' : mode.value ? 'שאלו את Genie' : 'בחרו תבנית'
      return
    }
    if (!$('#modeBox').hidden)
      $('#idea').placeholder = thread
        ? state?.genie?.cloud && !state.genie.desktop
          ? 'צ׳אט פרטי עם Astra בשרת'
          : 'הודעה לשיחה הפרטית ב־Codex'
        : ['design', 'medium', 'max'].includes(mode.value)
          ? mode.value === 'max'
            ? 'Astra 6.3 · תכנון מרבי, עשוי לקחת כמה דקות'
            : mode.value === 'medium'
              ? 'Astra 6.3 · תכנון מהיר'
              : 'תארו דגם או הדביקו קישור ל־YouTube'
          : 'בחרו תבנית ומידות'
  }
  mode.onchange = hint
  function status(s) {
    if (s?.waiting && !state?.waiting) toast((s.deviceName || '') + ' · המכשיר זוהה וממתין לאישור בסדנה')
    const joined = state?.waiting && s?.genie?.enabled
    state = s
    const g = s?.genie,
      list = s?.room?.list || []
    if (g)
      mode.querySelector('[value="thread"]').textContent = g.cloud
        ? g.desktop
          ? 'צ׳אט · Mac'
          : 'צ׳אט · שרת'
        : 'צ׳אט'
    const online = list.filter((x) => x.online && x.role !== 'waiting')
    const pending = list.filter((x) => x.role === 'waiting')
    const count = $('#people')
    button.classList.toggle('online', !!g?.link)
    button.classList.toggle('waiting', !!(hosted && linked() && !g))
    count.hidden =
      !pending.length && !online.length && !s?.waiting && !button.classList.contains('waiting')
    count.classList.toggle('attention', !!pending.length)
    count.textContent = pending.length
      ? '+' + pending.length
      : button.classList.contains('waiting')
        ? '…'
        : String(online.length)
    button.title = pending.length
      ? 'מכשיר חדש ממתין לאישור'
      : g?.link
        ? 'Genie Link מחובר'
        : s?.waiting
          ? 'ממתין לאישור המארח'
          : button.classList.contains('waiting')
            ? member()
              ? 'מתחבר מחדש לסדנה…'
              : 'מתחבר לסדנה…'
            : 'חיבור לסדנה'
    const first = pending.find((x) => !priorPending.has(x.id))
    if (first) toast(first.name + ' ממתין לאישור · לחצו על Genie Link')
    if (joined) toast('התחברתם לסדנה. אפשר לשלוח בקשות ל־Genie.')
    if (s?.room) priorPending = new Set(pending.map((x) => x.id))
    // A returning member can queue a design while the workshop reconnects.
    // Keep the private chat route unavailable until the host proves ownership.
    if (g?.enabled || (!s && !initialized && hosted && member())) {
      mode.querySelector('[value="thread"]').disabled = !g?.direct
      mode.querySelector('[value="thread"]').hidden = !g?.direct
      if (!initialized) {
        mode.value = 'design'
        initialized = true
      }
      if (g && !g.direct && mode.value === 'thread') mode.value = 'design'
      $('#modeBox').hidden = false
      $('#spark').hidden = true
      hint()
    } else if (!hosted || !linked() || s?.waiting) {
      mode.value = ''
      initialized = false
      $('#modeBox').hidden = true
      $('#conversation').hidden = true
      $('#spark').hidden = false
      $('#findRefs').hidden = $('#attach').hidden = false
    }
    if ($('#dialog').open && $('#roomList')) {
      if (g) renderMembers()
      else if (s) close()
    }
    // The user may have opened this dialog while the first dial was pending.
    if ($('#dialog').open && g?.link && ($('#retryLink') || $('#waiting'))) {
      close()
      if (!joined) toast('Genie Link מחובר')
    }
  }
  status()
  async function change(action, target, label) {
    const result = await api('room', { action, target, label })
    await sync()
    return result
  }
  function renderMembers() {
    const room = state?.room || { list: [] },
      key = JSON.stringify(room)
    if (lastRoom === key) return
    lastRoom = key
    const owner = state.genie.owner
    const rows = room.list
    const row = (x) => {
      const pending = x.role === 'waiting'
      const id = esc(x.id)
      return (
        '<div class="person"><i class="' +
        (pending ? 'new' : x.online ? 'here' : '') +
        '"></i><div><bdi>' +
        esc(x.name) +
        '</bdi>' +
        (x.me ? ' · אני' : '') +
        '<small>' +
        (pending ? 'ממתין לאישור' : x.role === 'owner' ? 'בעלים' : x.online ? 'מחובר' : 'לא מחובר') +
        (x.automatic ? ' · כניסה אוטומטית' : '') +
        '</small></div>' +
        (pending ? '<button class="primary" data-allow="' + id + '">אישור</button>' : '') +
        (state.hostOnly && x.role === 'studio' && x.online
          ? '<button class="outline" data-personal="' + id + '">מכשיר שלי</button>'
          : '') +
        (owner && x.role !== 'owner'
          ? '<button class="outline" data-remove="' +
            id +
            '">' +
            (pending ? 'דחייה' : 'הסרה') +
            '</button>'
          : '') +
        '</div>'
      )
    }
    $('#roomList').innerHTML =
      rows
        .filter((x) => x.role === 'waiting')
        .map(row)
        .join('') +
        rows
          .filter((x) => x.role !== 'waiting')
          .map(row)
          .join('') || '<p>כאן יופיעו מכשירים כשיפתחו את האתר.</p>'
    if (owner) {
      const admission = $('#autoAccept')
      admission.hidden = typeof room.autoAccept !== 'boolean'
      admission.setAttribute('aria-checked', String(!!room.autoAccept))
      $('#admissionState').textContent = room.autoAccept ? 'פעילה' : 'כבויה'
      $('#admissionInfo').textContent = room.autoAccept
        ? 'כל מי שיפתח את האתר יוכל לראות קבצים ובקשות משותפות, לשלוח עבודות דרך החשבון המארח ולנהל את תור ההדפסה. כיבוי ינתק את מי שנכנס אוטומטית.'
        : 'מכשירים חדשים ימתינו לאישור כאן, אלא אם קיבלו קישור לצוות. הפעלה תאפשר לכל מי שיפתח את האתר להצטרף לסדנה.'
      $('#closeShare').hidden = !room.share
      $('#shareInfo').textContent = room.share
        ? 'בקישור הפעיל נותרו ' + Number(room.share.remaining) + ' כניסות. יצירת קישור חדש תחליף אותו.'
        : 'קישור אחד לשני דפדפנים חדשים, בתוקף לשבוע. שתפו אותו רק עם הצוות.'
    }
  }
  button.onclick = () => {
    const g = state?.genie
    if (!g || !g.link) {
      modal(
        'Genie Link',
        state?.waiting
          ? '<div id="waiting"><h3>המכשיר זוהה · <bdi>' +
              esc(state.deviceName) +
              '</bdi></h3><p>המארח רואה את המכשיר בסדנה. ברגע שיאשר, החיבור ייפתח כאן אוטומטית. אם קיבלתם קישור לצוות, פתחו אותו לכניסה מיידית.</p><p>בינתיים אפשר לערוך תבניות ולהוריד STL.</p></div>'
          : '<h3>חיבור לסדנה</h3><p>האתר מתחבר לשרת אוטומטית. בינתיים אפשר להמשיך לעצב לפי תבניות ולהוריד STL.</p><button id="retryLink" class="outline">ניסיון נוסף</button>'
      )
      if ($('#retryLink'))
        $('#retryLink').onclick = () => {
          close()
          sync()
        }
      return
    }
    const mine = state.room?.list.find((x) => x.me)
    modal(
      'Genie Link',
      '<section class="room"><h3>הסדנה המשותפת</h3>' +
        (g.cloud
          ? '<p dir="auto">Server 2 · הספרייה ויצירת הדגמים פועלות גם כשהמחשב האישי כבוי.' +
            (g.direct
              ? g.desktop
                ? ' הצ׳אט הפרטי מחובר ל־Mac.'
                : ' הצ׳אט הפרטי זמין דרך Astra בשרת, ללא גישה למחשב האישי.'
              : '') +
            '</p>'
          : '') +
        (g.owner
          ? '<button type="button" id="autoAccept" class="outline" role="switch" aria-label="הצטרפות אוטומטית" aria-describedby="admissionInfo" aria-checked="false">הצטרפות אוטומטית <span id="admissionState"></span></button><p id="admissionInfo"></p><div class="buttons"><button id="shareRoom" class="primary">העתקת קישור לצוות</button><button class="outline" id="closeShare" hidden>ביטול הקישור</button></div><p id="shareInfo"></p><div id="sharedLink"></div>'
          : '<p>תארו מודל או שאלו שאלה. Genie מתחיל לעבוד ברגע שהבקשה מגיעה לסדנה. בקשות העיצוב והקבצים משותפים לצוות.</p>') +
        '<div id="roomList"></div>' +
        (mine
          ? '<form id="renameDevice"><input class="editor" aria-label="שם המכשיר" maxlength="32" value="' +
            esc(mine.name) +
            '"><button class="outline">עדכון שם</button></form>'
          : '') +
        (state.hostOnly
          ? '<button id="pairOwner" class="outline">פתיחת האתר כבעלים</button><p>השתמשו בדפדפן האישי שלכם בלבד. הבעלים יכול לשלוח משימות לשיחה הפרטית במחשב.</p><button id="resetPairs" class="plain">ביטול גישה לכל המכשירים</button>'
          : (g.direct && !g.cloud
              ? '<p>מצב צ׳אט מיועד לבעלים בלבד. הודעות לשיחה סגורה יכולות להמתין בתור. בחרו Genie לעבודה מיידית.</p>'
              : '') + '<button id="forget" class="plain">שכחת המכשיר בדפדפן</button>') +
        '</section>'
    )
    lastRoom = undefined
    renderMembers()
    const fail = (err) => {
      close()
      toast(err.message)
    }
    $('#roomList').onclick = async (e) => {
      const b = e.target.closest('button')
      if (!b) return
      if (b.dataset.personal) {
        if (confirm('רק למכשיר האישי שלך. לאפשר לו גישה לצ׳אט הפרטי ושליחת משימות עם הרשאות המחשב?')) {
          b.disabled = true
          try {
            await change('personal', b.dataset.personal)
          } catch (err) {
            fail(err)
          }
        }
        return
      }
      if (b.dataset.remove && !confirm('להסיר את הגישה למכשיר הזה?')) return
      b.disabled = true
      try {
        await change(b.dataset.allow ? 'allow' : 'remove', b.dataset.allow || b.dataset.remove)
      } catch (err) {
        fail(err)
      }
    }
    if ($('#autoAccept')) {
      $('#autoAccept').onclick = async (e) => {
        const b = e.currentTarget
        b.disabled = true
        try {
          await api('room', { action: 'autoAccept', enabled: !state.room.autoAccept })
          await sync()
        } catch (err) {
          fail(err)
        } finally {
          b.disabled = false
        }
      }
    }
    if ($('#shareRoom')) {
      $('#shareRoom').onclick = async (e) => {
        const b = e.currentTarget
        b.disabled = true
        try {
          const result = api('room', { action: 'share' })
          let copied = false
          try {
            if (typeof ClipboardItem !== 'undefined') {
              const text = result.then((x) => new Blob([x.url], { type: 'text/plain' }))
              await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text })])
            } else await navigator.clipboard.writeText((await result).url)
            copied = true
          } catch {}
          const { url } = await result
          if (!$('#sharedLink')) return
          $('#sharedLink').replaceChildren()
          if (copied) $('#sharedLink').textContent = 'הקישור הועתק. שלחו אותו לשני חברי הצוות.'
          else {
            const input = document.createElement('input')
            input.className = 'editor'
            input.readOnly = true
            input.dir = 'ltr'
            input.value = url
            $('#sharedLink').append(input)
            input.select()
          }
          await sync()
        } catch (err) {
          fail(err)
        } finally {
          b.disabled = false
        }
      }
      $('#closeShare').onclick = () => {
        $('#sharedLink').replaceChildren()
        change('close').catch(fail)
      }
    }
    if (mine)
      $('#renameDevice').onsubmit = async (e) => {
        e.preventDefault()
        try {
          await change('rename', null, $('#renameDevice input').value)
          close()
          toast('שם המכשיר עודכן')
        } catch (err) {
          fail(err)
        }
      }
    if (state.hostOnly) {
      $('#pairOwner').onclick = async (e) => {
        e.currentTarget.disabled = true
        try {
          const { url, error } = await api('link', { role: 'owner' })
          if (!url) throw Error(error)
          location.assign(url)
        } catch (err) {
          fail(err)
        }
      }
      $('#resetPairs').onclick = async () => {
        if (!confirm('לבטל את הגישה מכל הדפדפנים המחוברים?')) return
        try {
          await api('link', { role: 'reset' })
          close()
          toast('המכשירים נותקו')
        } catch (err) {
          fail(err)
        }
      }
    } else
      $('#forget').onclick = () => {
        if (confirm('לשכוח את החיבור השמור?')) forget()
      }
  }
  return status
}
export const labels = {
  queued: 'ממתין לעובד פנוי',
  opening: 'התקבל',
  sketching: 'סקיצת צורה',
  routing: 'הבנת הבקשה',
  searching: 'חיפוש STL ו־CAD',
  images: 'חיפוש תמונות',
  ranking: 'דירוג התאמות',
  video: 'ניתוח הסרטון',
  sourcing: 'פתיחה בסטודיו',
  sourced: 'דגם מהמאגר',
  designing: 'תכנון',
  building: 'יצירת גוף',
  checking: 'בדיקת הגאומטריה',
  reviewing: 'בדיקה חזותית',
  refining: 'שיפור המודל',
  repairing: 'תיקון הגאומטריה',
  draft: 'טיוטה שדורשת בדיקה',
  ready: 'מוכן לבדיקה',
  working: 'בעבודה',
  inbox: 'בתור לשיחה',
  answered: 'התקבלה תשובה',
  error: 'נדרשת בדיקה',
  stopped: 'נעצר',
  interrupted: 'הופסק',
}
export const running = (t) =>
  t &&
  [
    'queued',
    'opening',
    'sketching',
    'routing',
    'searching',
    'images',
    'ranking',
    'video',
    'sourcing',
    'designing',
    'building',
    'checking',
    'reviewing',
    'repairing',
    'refining',
    'working',
    'inbox',
  ].includes(t.progress.stage)
export function activity(m) {
  const t = m.task
  if (!t) return ''
  const p = t.progress,
    busy = running(t)
  const engine = t.engine || p.engine
  const report = (x) =>
    '<strong>' +
    esc(labels[x.stage] + (x.pass ? ' · סבב ' + x.pass : '')) +
    '</strong> · <bdi>' +
    esc(x.label) +
    '</bdi>'
  const percent = p.total ? Math.min(100, Math.floor((p.done / p.total) * 100)) : null
  return (
    '<section class="task"><div class="taskTitle"><span>' +
    (t.mode === 'thread'
      ? 'צ׳אט פרטי'
      : 'Genie · גרסה ' +
        Number(t.revision) +
        (engine
          ? ' · <bdi dir="ltr">' + esc(engine.model) + ' · ' + esc(engine.effort) + '</bdi>'
          : '')) +
    (p.metrics?.sculta || (busy && p.kernel === 'sculta') ? ' · Sculta' : '') +
    '</span><span>' +
    (percent === null ? '' : percent + '%') +
    '</span></div>' +
    '<div aria-live="polite">' +
    report(p) +
    '</div>' +
    (busy || p.total
      ? '<progress aria-label="התקדמות" max="100" ' +
        (percent === null ? '' : 'value="' + percent + '"') +
        '></progress>'
      : '') +
    (p.size
      ? '<bdi dir="ltr">' +
        mm(p.size) +
        ' · ' +
        (Number.isFinite(p.volume) ? (p.volume / 1000).toFixed(2) + ' cm³ · ' : '') +
        Number(p.triangles) +
        ' △</bdi>'
      : '') +
    '<details data-log="' +
    m.id +
    '"><summary>יומן פעילות · ' +
    p.history.length +
    '</summary>' +
    p.history
      .map(
        (x) =>
          '<div><time>' +
          new Date(x.time).toLocaleTimeString('he-IL') +
          '</time> ' +
          report(x) +
          '</div>'
      )
      .join('') +
    '</details></section>'
  )
}
