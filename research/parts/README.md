# איתור חלקי רכב להדפסה

**נקודת פתיחה טובה היא כיסוי דקורטיבי לתא המטען שיש לו דוגמה שלמה למדידה.** מתחילים בזיהוי החלק, מודדים את החיבורים ומדפיסים דוגמת התאמה קטנה על שולחן העבודה. אם יש רק צילום או שרטוט מפורק, משאירים את המידות החסרות פתוחות.

בבדיקה לא נמצא מאגר ציבורי אחד שמכסה את כל הדגמים, מספרי החלקים, המידות ההנדסיות וזכויות הייצור. [רשימת המקורות](sources.json) כוללת 17 מקורות עם קישורים, סוג גישה, מידע זמין ומגבלות שימוש. [ארבע הדוגמאות](examples.json) מיועדות לזיהוי ראשוני בלבד. לכולן `printReady: false` וטרם אושר להן ייצור מסחרי.

## חיפוש מקומי

מריצים משורש הפרויקט עם Node.js. החיפוש עובר על הדוגמאות בלבד, גם בלי רשת. אפשר לחפש לפי מספר מקורי או מחודש, שם בעברית, דגם, צד או מספר ספק.

```sh
node research/parts/find.mjs 67491-14111
node research/parts/find.mjs 6749114H01
node research/parts/find.mjs Supra A70 LH
node research/parts/find.mjs "תא המטען"
```

שתי הפקודות הראשונות מחזירות את אותו כיסוי ימני. [ברשימת טויוטה משנת 2025](https://toyotagazooracing.com/-/media/TMC/tgr/global/contents/gr/heritage/pdf/2025/A70Supra_en.pdf#page=2) וגם [בעדכון מינואר 2026](https://toyotagazooracing.com/-/media/TMC/tgr/global/contents/gr/heritage/pdf/A70Supra_en.pdf#page=2) מופיעים שני כיסויי דלת קדמית של Supra A70 שיוצרו מחדש בהדפסת תלת־ממד. לכל צד מספר נפרד. הרשימות מספקות מידע על התהליך אך אין בהן קובץ להדפסה.

## היכן לחפש

| שאלה | מקור מתאים | גבול השימוש |
|---|---|---|
| מה מספר החלק בישראל? | [מאיר](https://updates.mct.co.il/parts/) לחיפוש ידני, [מ.ר.מ MultiCat](https://www.mrm.co.il/tools-and-products) לבדיקת חיבור מסחרי | יש לוודא גרסה ושנת ייצור מול היבואן. |
| לאיזה רכב מתאים החלק? | [PartSouq](https://partsouq.com/en/catalog/) לזיהוי ראשוני, [TecDoc](https://www.tecalliance.net/products/cards/tecdoc-web-service) להתאמות מספקים, [Auto Care](https://www.autocare.org/data-and-information/data-standards/databases) לתקני החלפת מידע באמריקה | נדרש מידע התאמה ספציפי מהספק. אותו שם דגם עשוי להתייחס לגרסאות שונות בשווקים שונים. |
| מה המיקום במכלול ישן? | [Porsche Classic](https://assets-v2.porsche.com/us/-/media/Project/PCOM/SharedSite/PorscheClassic/Original-Parts-Catalogue/PDF-EN-US/KAT517_USA_911_98_KATALOG#page=557) ו־[Toyota GR Heritage](https://toyotagazooracing.com/gr/heritage/about/) | תרשים מפורק מסייע בזיהוי. יש לשמור בנפרד את מספר החלק הישן ואת המספר שהחליף אותו. |
| אילו מידות זמינות? | [תפסן Auveco](https://www.auveco.com/toyota-cowl-pnl-luggage-comp-retainer-16mm-hd-dia-19552) ו[מרווחי אביזרים של Ford](https://wwwac.ownaem.ford.com/content/dam/global-owner/ford/us/en-us/documents/maverick/Ford-Maverick-FITS-Ford-Intergrated-Tether-System.pdf) | הספק מפרט שלוש מידות של תחליף. פורד מציגה מרווחים משוערים. בשני המקרים חסרים נתוני ייצור מלאים. |
| היכן אפשר להשיג CAD מהיצרן? | [SEMA Tech Transfer](https://www.semagarage.com/labs/product-development) מספקת גם סריקות לחלק מהדגמים | [תנאי הקבלה](https://sites.sema.org/ext-assets/garage/Tech_Transfer_Enrollment_Requirements.pdf) מחייבים חברות עסקית כיצרן ואישור. לעסק בהקמה נדרשת גם תוכנית עסקית. לבדוק זכאות מישראל וכיסוי לפני רכישה. |

לבדיקת התרחבות אזורית יש גם [ממשק לסין](https://developer.tecalliance.cn/zh/introduction/), [קטלוג ליצרנית בהודו](https://www.marutisuzuki.com/genuine-parts/car-care/hardware/clips) ו[ספק התאמות בברזיל](https://fraga.com.br/master-de-produtos/).

## תנאים לשימוש בפרויקט ציבורי

- שמרו ב־Git רק קוד, קישורים, מידע פתוח מתועד ומודלים שיש לכם זכות לפרסם. `publicReuse: not_cleared` מציין שהרשאה להפצה טרם אומתה. מידע מובנה של [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing) זמין ב־CC0, אך [שדה מספר החלק](https://www.wikidata.org/wiki/Property:P13802) אינו מבטיח כיסוי או התאמה.
- [תנאי partslink24, סעיף 6](https://www.partslink24.com/pl24-html/default/en/tos.html) אוסרים גישה אוטומטית והטמעה בתוכנה אחרת. [TecAlliance](https://www.tecalliance.net/our-customer-contracts-faqs) מתנה שמירה, הצלבה והצגה מסחרית בהסכם. לפני חיבור ספק יש לברר אילו שדות מותר להציג, כמה זמן לשמור אותם והאם מותר להעבירם לצד שלישי או למערכת AI. אין לפרסם מספרי שלדה, לוחיות זיהוי או מדיה של לקוחות.
- בדקו בנפרד רשות להפצת קובץ ורשות למכירת ההדפס. לדוגמה, [Open Car Parts](https://github.com/c4baceira/open-car-parts) משתמש ברישיון [CC BY-NC-SA](https://creativecommons.org/licenses/by-nc-sa/4.0/) המגביל שימוש מסחרי. גם [CC0](https://creativecommons.org/publicdomain/zero/1.0/) אינו מסדיר פטנטים וסימני מסחר.
- לפני הצעת חלקי רכב למכירה בישראל, בדקו לגבי סוג המוצר הספציפי את דרישות משרד התחבורה ל[ייצור או התקנה](https://www.gov.il/he/service/request-for-licensing-factory-for-production-or-installation-of-various-automotive-products) ול[סחר](https://www.gov.il/he/service/request-for-trade-license-in-transport-products). הפיילוט המוצע מוגבל לדוגמאות דקורטיביות על שולחן עבודה. חלקים שמשפיעים על היגוי, בלימה, כריות אוויר, חגורות, דלק או נשיאת עומס מחוץ להיקפו.

## תיעוד ניסיון ראשון

1. רשמו מותג, דגם, דור, שוק, חודש ייצור, רמת גימור, צד ותמונת מספר החלק. אם חסר ערך השאירו `null`. אין לפרש שדה ריק כהתאמה לכל הגרסאות.
2. צלמו חזית, גב ופרופיל עם סרגל במישור הנמדד. מדדו בקליבר את המפתח, עובי הפנל, מיקום התפסים ועומק הכניסה. ליד כל מידה שמרו יחידה, מקור וטווח אי־ודאות. סמנו אומדן מתמונה במפורש.
3. תכננו קטע קטן של אזור החיבור ובדקו אותו מול הדוגמה המקורית. תעדו גרסת מודל, חומר, כיוון הדפסה, מידות בפועל ותוצאת ההרכבה. אישור התאמה לדוגמה אחת אינו אישור בטיחות או התאמה לכל שנתון.
