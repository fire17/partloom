# איך מוצאים דגם שאפשר לייצר

בדיקת המקורות נערכה ב־19 בדצמבר 2026. [רשימת המקורות](sources.json) כוללת שמונה מקורות, מהם חמישה עם קישור לחיפוש לפי מונח. [רשימת הדוגמאות](examples.json) כוללת שבעה קישורים לדגמים, ליוצרים ולרישיונות. בדקנו את הקישורים ואת סוגי הקבצים. טרם בדקנו הדפסה, התאמה פיזית או זכויות לייצור מוצר מסוים. המאגר מכיל קישורים בלבד, ללא קובצי מודלים של צדדים שלישיים.

## בחירת מקור

| צורך | איפה להתחיל | מה לוודא |
| --- | --- | --- |
| חלק פנים לרכב | [חיפוש Civic ב־CarCad Index](https://carcadindex.com/search?q=civic) מצא בין היתר [תפס לקונסולה לשנים 2006–2011](https://carcadindex.com/models/091b969f-4aa9-40a2-a4b5-12a6aacfdecb). [מאגר אביזרים של Škoda](https://www.printables.com/@Skoda) כולל גם [דגמים שייצורם הופסק](https://www.skoda-storyboard.com/en/press-releases/3d-printable-accessories-take-simply-clever-to-the-next-level/). | להתחיל במק״ט, להוסיף דור, שנתון, שוק, רמת גימור וצד התקנה. לאמת מול החלק בפועל. |
| מידות מהיצרן | [שרטוט מרווחים של Ford Maverick FITS](https://wwwac.ownaem.ford.com/content/dam/global-owner/ford/us/en-us/documents/maverick/Ford-Maverick-FITS-Ford-Intergrated-Tether-System.pdf) או [קובצי CAD של Framework](https://github.com/FrameworkComputer/Framework-Laptop-16) | בשרטוט של Ford חלק מהמרווחים מקורבים ובאינצ׳ים. ב־Framework יש גם קובצי STEP וגם [חלק חלופי בקובצי STL](https://github.com/FrameworkComputer/Framework-Laptop-16/tree/main/Touchpad). |
| דגם לבית, לגינה או לנוי | [אגרטלים ב־Printables](https://www.printables.com/search/models?q=vase), [חיפוש ב־Thingiverse](https://www.thingiverse.com/search?q=plant%20clip) או [MakerWorld](https://makerworld.com/en/search/models?keyword=plant%20clip) | ב־[Printables כל יוצר בוחר רישיון](https://www.prusa3d.com/page/terms-of-service-of-printables-com_231249/). ב־MakerWorld יש [פרופילי הדפסה](https://blog.bambulab.com/makerworld-one-step-printing/) וגם [מנויים מסחריים לתדפיסים](https://blog.bambulab.com/empowering-our-creators-with-new-commercial-license-membership/). לוודא מה כלול ברישיון. |
| חלק לפי מידות | [OpenSCAD ב־GitHub](https://github.com/search?q=plant%20language%3AOpenSCAD&type=repositories) או [ספריית BOSL2](https://github.com/BelfrySCAD/BOSL2) | קובץ SCAD דורש עיבוד וייצוא. לבדוק תלות בספריות, רישיונות ויחידות מידה לפני הייצוא. |

## דוגמאות שמאפשרות להתחיל

- [סימנייה שטוחה](https://github.com/openscad/openscad-advent-calendar-2025/tree/main/GingerBreadManBookmark), [קופסת מתנה](https://github.com/openscad/openscad-advent-calendar-2025/tree/main/GiftBox) ו[פסלון פינגווין](https://github.com/openscad/openscad-advent-calendar-2025/tree/main/Penguin) מסומנים CC0 ב[רשימת המחברים](https://github.com/openscad/openscad-advent-calendar-2025). לסימנייה ולקופסה יש גם 3MF. יש לפתוח את הגאומטריה ולבחור פרופיל מקומי שמתאים ל־P2S.
- [כלי משושה לעפרונות](https://github.com/acme/hexvahl) זמין ב־STL וב־SCAD תחת CC0. [מחולל למכל פנימי לעציץ](https://github.com/k0nze/plant_pot_insert_generator) פורסם תחת CC BY-SA 4.0.
- [מתאם כוסות ל־Tesla Model 3](https://github.com/thelleha/TeslaModel3CupHolder) כולל STL וקוד OpenSCAD. [רישיון המאגר](https://github.com/thelleha/TeslaModel3CupHolder/blob/main/LICENSE) הוא MIT. בודקים את תחולתו על התוצר ושומרים את הודעות הזכויות והרישיון בעת הפצת הקוד. ההתאמה לשנתון ולגרסת הקונסולה טעונה מדידה.

## לפני שמציעים הדפסה בתשלום

לכל דגם שומרים קישור למקור, שם יוצר, גרסה, תאריך בדיקה, נוסח הרישיון והשינויים שבוצעו. מתעדים בנפרד אם מותר לשנות, להפיץ קובץ ולמכור תדפיס. בהיעדר רישיון ברור עוצרים את המסלול המסחרי עד לקבלת הרשאה. גם [מאגר GitHub ציבורי](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository) עשוי להיות מוגן בזכויות יוצרים.

- [CC0](https://creativecommons.org/publicdomain/zero/1.0/) מאפשר שימוש מסחרי מבחינת זכויות היוצרים שבעל הזכויות ויתר עליהן. פטנטים, סימני מסחר וזכויות של אחרים דורשים בדיקה נפרדת.
- [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) דורש ייחוס, קישור לרישיון וציון שינויים בעת שיתוף. [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) מוסיף חובת שיתוף עיבודים ברישיון זהה או תואם.
- [NC](https://creativecommons.org/licenses/by-nc/4.0/) מגביל שימוש מסחרי. [ND](https://creativecommons.org/licenses/by-nd/4.0/) מגביל הפצה של עיבוד. לדוגמה, [Open Car Parts](https://github.com/c4baceira/open-car-parts) מסומן CC BY-NC-SA 4.0 ולכן אינו מקור אוטומטי להזמנות בתשלום.

להתאמה מכנית שומרים מקור לכל מידה ומבחינים בין נתון יצרן, מדידה בפועל ואומדן מתמונה. מודדים קוטר, עובי, מרחק בין מרכזי חורים ומרווחי הרכבה. מדפיסים קודם דגימת חיבור זולה, מתעדים חומר והגדרות ומבקשים בדיקת התאמה לפני הדפסה מלאה. חלקי בטיחות לרכב וחיבורים למערכות גז או לחץ נשארים מחוץ למסלול ההדפסה העצמית.

## שימוש בתוכנה

בשדה `searchUrl` מחליפים את `{query}` פעם אחת ב־`encodeURIComponent(query.trim())`. כאשר הערך `null` פותחים את `url`. מוציאים חיפוש רק בפעולת משתמש, בלי פרטי לקוח, מספר רכב, VIN, תמונות או תיאור פרטי של העבודה. בבדיקות גישה אוטומטית חלק מאתרי הקהילה החזירו מסך אימות. הקישורים נועדו לפתיחה בדפדפן.

[GitHub REST API](https://docs.github.com/en/rest/search/search#search-repositories) מאפשר חיפוש מאגרים לפי שפה ומזהה רישיון. [חיפוש דוגמה לאגרטל](https://api.github.com/search/repositories?q=vase%20language%3AOpenSCAD%20license%3Acc0-1.0) החזיר את Hexvåhl. יש לכבד את מכסת הבקשות, לשמור תוצאות זמנית ולבדוק קבצים בנפרד. ב־[Thingiverse מתקיים דיון רשמי על תנאי הגישה ל־API](https://forum.thingiverse.com/t/thingiverse-api-please-share-your-feedback/984). לפני פיתוח מחבר מסחרי יש לוודא הרשאה ותנאים עדכניים מול כל ספק.
