"""Package only the delivered questionnaire and its opening instructions."""
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

here = Path(__file__).resolve().parent
html_path = here / 'Madar_Leave_Permissions_Questionnaire_AR.html'
html_bytes = html_path.read_bytes()
qa = json.loads((here / 'questionnaire-html-qa.json').read_text(encoding='utf-8'))
assert hashlib.sha256(html_bytes).hexdigest() == qa['htmlSha256'], 'Final HTML hash mismatch'
instructions = '''استبيان مدار لمدير الشؤون الإدارية

1. فك ضغط المجلد أولًا.
2. افتح Madar_Leave_Permissions_Questionnaire_AR.html في المتصفح.
3. يختار مدير الشؤون الإدارية إجابة واحدة من أربعة خيارات لكل سؤال.
4. يستخدم الملاحظات الاختيارية لتوضيح السياسة أو القيم أو مرجع اللائحة.
5. بعد كل جلسة يضغط «حفظ ملف الإجابات JSON» ويحتفظ بالملف.
6. لاستكمال الإجابات يفتح الاستبيان نفسه ويختار «تحميل مسودة إجابات JSON».
7. بعد الانتهاء يسلم ملف الإجابات للمراجعة واعتماد السياسة قبل البرمجة.

الاستبيان 122 سؤالًا في 16 محورًا، والمراجع الرسمية داخل الملف.
لا يحتاج تشغيل مدار أو خادمًا. لا توجد إجابات محددة مسبقًا.
الإجابات تبقى في ذاكرة الصفحة حتى حفظها، وقد تفقد عند إغلاقها أو إعادة تحميلها دون حفظ.
لا ترسل بيانات موظفين فعلية أو تقارير طبية أو كلمات مرور ضمن الإجابات.
'''
target = here.parent / 'Madar_Leave_Questionnaire_AR.zip'
folder = 'Madar_Leave_Questionnaire_AR/'
with ZipFile(target, 'w', compression=ZIP_DEFLATED, compresslevel=9) as archive:
    archive.writestr(folder + html_path.name, html_bytes)
    archive.writestr(folder + 'START_HERE_AR.txt', instructions.encode('utf-8-sig'))
with ZipFile(target) as archive:
    assert archive.testzip() is None, 'ZIP integrity failure'
    names = archive.namelist()
    assert len(names) == 2
    assert all(name.startswith(folder) and '..' not in name and not name.startswith('/') for name in names)
    assert archive.read(folder + html_path.name) == html_bytes, 'HTML changed during packaging'
    assert archive.read(folder + 'START_HERE_AR.txt').decode('utf-8-sig') == instructions
report = {'followUp':'C-266','dateRiyadh':'2026-12-02','archive':str(target.relative_to(here.parents[1])).replace('\\','/'),
          'bytes':target.stat().st_size,'sha256':hashlib.sha256(target.read_bytes()).hexdigest(),
          'entries':names,'htmlSha256':qa['htmlSha256'],'questionCount':122,'sectionCount':16,
          'zipIntegrityPassed':True,'htmlUnchanged':True,'instructionsUtf8Verified':True,
          'draftsOrTestAnswersIncluded':False,'productCodeOrDatabaseChanged':False}
(here / 'questionnaire-package-qa.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
print(json.dumps({'archive':report['archive'],'bytes':report['bytes'],'entries':2,'verified':True}))
