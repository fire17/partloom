// The browser and host must agree before a pronoun like "recreate it" can
// attach the open scene. The host also enforces this for older clients.
const pictures =
  /\b(?:images?|photos?|photographs?|pictures?|pics?|visual references?)\b|תמונה|תמונות|צילו[םמ]|תצלו[םמ]|רפרנס/i
const lookup =
  /\b(?:look(?:ing)? (?:up|for)|search(?:ing)?|find|fetch|browse|online|web|internet|google|show me|retrieve|get me)\b|חפש|תמצא|למצוא|ברשת|באינטרנט|מהאינטרנט|מגוגל|תראה לי|מהרשת/i
const build =
  /\b(?:re[- ]?create|rebuild|reproduce|reconstruct|replicate|sculpt|make|build|design|create|remodel|model (?:it|this|the)|turn .+ into|generate|3d print)\b|שחזר|לשחזר|תבנה|לבנות|תכין|תייצר|ליצור|צור|תעצב|לפסל|למדל|תמדל|תעשה|לשכפל|לייצר|(?:^|\s)ו?בנה|הכן|תכנן|תפסל|שחזור/i
const photoBasis =
  /\b(?:(?:from|using|based on|with|use) (?:only |just |solely |exclusively )?(?:the |these |web |online |reference |a |an )?(?:photos?|photographs?|pictures?|images?)|(?:photos?|photographs?|pictures?|images?)[ -](?:alone|only)|(?:only|just) (?:images?|photos?|pictures?))\b|(?:לפי|על סמך|בעזרת|מתוך|מ)[ ה]*(?:תמונ|צילו)|(?:תמונות|תמונה|צילומים) בלבד/i
const noMesh =
  /(?:\b(?:without|no|never|avoid|exclude|skip|don['’]?t|do not|not (?:from|using))\b|בלי|ללא|אל תחפש|לא להשתמש|לא לחפש|אל תשתמש)[^,.!?\n]{0,55}?(?:stls?\b|\b(?:meshes|mesh|3d files?|3d models?)\b|קבצי תלת מימד|מודל מוכן|דגם מוכן)/i
const offline =
  /\b(?:offline|no (?:web|internet|online)|without (?:the )?(?:web|internet)|(?:do not|don['’]?t|never) (?:use (?:the )?(?:web|internet)|search (?:the web|online|for (?:photos|images))|look (?:for|up) (?:photos|images)))\b|בלי אינטרנט|ללא אינטרנט|אל תחפש תמונות|בלי חיפוש ברשת/i
export function referenceIntent(body, strategy = 'auto', attached = false) {
  const text = String(body || '')
    .trim()
    .replace(/\s+/g, ' ')
  if (strategy === 'create') return
  const skipMeshes = noMesh.test(text)
  const positive = text.replace(noMesh, '')
  if (offline.test(positive)) return 'create'
  if (strategy === 'inspiration' || strategy === 'images') return strategy
  const wantsPhotos = pictures.test(text)
  if (!wantsPhotos) {
    // Excluding STL may mean the user wants a different file or a drawing.
    if (
      skipMeshes &&
      /\b(?:step|stp|cad|iges|igs|blueprints?|drawings?)\b|שרטוט|תרשים|בלופרינט/i.test(text)
    )
      return
    return skipMeshes ? 'create' : undefined
  }
  const web = lookup.test(positive)
  const local =
    attached || /\b(?:attached|uploaded|my photos?|my pictures?|my images?)\b|צירפתי|שהעליתי/i.test(text)
  if (!web && local) return skipMeshes || photoBasis.test(text) ? 'create' : undefined
  if (!skipMeshes && /\bstls?\b/i.test(text) && !photoBasis.test(text)) return
  if (web || skipMeshes || photoBasis.test(text))
    return build.test(text) || (!web && photoBasis.test(text)) ? 'inspiration' : 'images'
}
