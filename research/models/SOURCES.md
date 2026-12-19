# חיפוש קובצי STL בסטודיו

החיפוש מוריד קובץ לפי בחירת המקורות ומכין ממנו תצוגה לבדיקה. הקישור בכל תוצאה מוביל לדף המקור. לפני שינוי, הפצה או מכירה יש לבדוק את פרטי הקובץ ואת תנאי הרישיון שם. התאמה לפי שם או צורה אינה אישור למידות, לעומס או להתאמה לרכב.

## מאיפה מגיעים הדגמים

- [3DBenchy המקורית של Creative Tools](https://github.com/CreativeTools/3DBenchy/blob/b542785f9642ab39db8a778a0ccc934b3ebd829a/Single-part/3DBenchy.stl) היא סירת הכיול של Daniel Norée. [הודעת NTI מפברואר 2025](https://www.nti-group.com/home/news/3dbenchy/) ו[הודעת הפרויקט](https://www.3dbenchy.com/3dbenchy-sets-sail-into-the-public-domain/) מתעדות את המעבר לנחלת הכלל. קובץ הסירה השלמה מכיל 225,706 משולשים. הגה, גג וגוף סירה מוצגים כרכיבים נפרדים. כל ארבעת הקבצים נבדקים מול ערכי SHA-256 קבועים.
- [Thingi10K של Qingnan Zhou ו־Alec Jacobson](https://huggingface.co/datasets/Thingi10K/Thingi10K) כולל 10,000 קובצי הדפסה מתוך 2,011 פרסומים ב־Thingiverse. החיפוש קורא את [טבלאות המקור](https://huggingface.co/datasets/Thingi10K/Thingi10K/tree/2d5d3b2f3cd3711028ad75b12788c13b25559ec6/metadata) ובוחר רשומות STL עם יוצר, רישיון עקבי בשתי טבלאות ורשת מסומנת כסגורה ותקינה בקצוות ובקודקודים. במהדורה הזו 4,924 רשומות עוברות את הסינון הראשוני. רק קבצים רלוונטיים יורדים בנפרד. בדיקות הגודל והגאומטריה עשויות לפסול חלק מהם. רישיון התוכנה של המאגר [נפרד מרישיון כל דגם](https://github.com/Thingi10K/Thingi10K#license). כאשר המטא־נתונים אינם מציינים גרסת רישיון, יש לבדוק אותה בדף הפרסום המקורי.
- [Wikimedia Commons](https://commons.wikimedia.org/wiki/Category:STL_files) מספקת [חיפוש](https://www.mediawiki.org/wiki/API:Search), [רשימות קבצים בקטגוריות](https://www.mediawiki.org/wiki/API:Categorymembers) ו[פרטי יוצר ורישיון](https://www.mediawiki.org/wiki/API:Imageinfo). כשמנוע החיפוש עמוס נבדקות קטגוריות רלוונטיות. הכיסוי במצב הזה חלקי.
- [מאגרי GitHub ציבוריים](https://docs.github.com/en/rest/search/search#search-repositories) נבדקים לפי הרישיון שזוהה במאגר ולפי [רשימת הקבצים](https://docs.github.com/en/rest/git/trees#get-a-tree). תוצאה כזו מסומנת כרישיון ברמת המאגר. נדרש לבדוק את תחולתו על הקובץ. החיפוש אנונימי וכפוף ל[מכסות GitHub](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api). שני מקורות שנבדקו פרטנית הם [אגרטל Hexvåhl](https://github.com/acme/hexvahl#license) ו[לוח משטח המגע של Framework Laptop 16](https://github.com/FrameworkComputer/Framework-Laptop-16/tree/main/Touchpad). אורך הלוח 351.6 מ״מ והוא חורג מרוחב משטח ההדפסה של P2S.
- [NASA 3D Resources](https://science.nasa.gov/3d-resources/) מפרסמת דגמים להורדה. האינדקס המקומי כולל שמות וגדלים של 288 קבצים מתוך [תיקיית ההדפסה במהדורה הקבועה](https://github.com/nasa/NASA-3D-Resources/tree/11ebb4ee043715aefbba6aeec8a61746fad67fa7/3D%20Printing). חלק מהקבצים מייצגים רכיב בערכה או נכתבו ביחידות אחרות. יש לבדוק את קנה המידה ואת [הנחיות השימוש של NASA](https://www.nasa.gov/nasa-brand-center/images-and-media/).

## בדיקות ותחזוקה

המודול מקבל מילות חיפוש שכבר סוננו. בקשות החיפוש החיצוניות כוללות אותן בלבד. קובצי המשתמש וההודעה המלאה אינם חלק מהבקשה הזו. קישורי הורדה זמניים של מאגרי נתונים אינם מועברים ללקוח.

גודל הקובץ מוגבל ל־12,500,000 בתים ול־250,000 משולשים. קובץ גדול מדי נפסל גם כשגודלו חסר בכותרות התשובה. הקטלוג אינו שומר קובצי STL במאגר הקוד. נתוני החיפוש זמינים בזיכרון, ואילו שמירת התוצאות שנבחרו מתבצעת בסדנה.

להרצת בדיקות ללא גישה לאינטרנט הפעילו `node --test test/stl-sources.test.js`.

לעדכון [אינדקס NASA](../../server/stl-nasa.json) יש לבחור מזהה מהדורה בספריית המקור, לקרוא את עץ הקבצים שלה בעזרת Git Trees ולשמור רק נתיבים יחסיים וגדלים מתיקיית `3D Printing/`. האינדקס משמיט קבצים החורגים מהמגבלה ושמות המכילים `insignia`, `emblem` או `logo`. יש להתאים את `NASA_REV` באותו עדכון ולבדוק את הקישורים מול אותה מהדורה.
