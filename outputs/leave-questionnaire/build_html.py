"""Create the self-contained, four-choice Arabic HR questionnaire.

Uses the reviewed questionnaire JSON only. No application imports, network,
database, storage, dependency installation, or preselected answers.
"""
from __future__ import annotations

import hashlib
import html
import json
import re
from html.parser import HTMLParser
from pathlib import Path


HERE = Path(__file__).resolve().parent
SOURCE = HERE / "questionnaire.json"
LETTERS = ("أ", "ب", "ج", "د")
VALUES = ("A", "B", "C", "D")


def esc(value) -> str:
    return html.escape(str(value), quote=True)


class FormParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.groups: dict[str, list[str]] = {}
        self.preselected = 0
        self.remote_assets = []
        self.section_count = 0
        self.form_count = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "input" and a.get("type") == "radio":
            self.groups.setdefault(a["name"], []).append(a["value"])
            self.preselected += "checked" in a
        if tag in ("script", "img", "iframe", "link", "audio", "video"):
            for key in ("src", "href"):
                if a.get(key, "").startswith(("http:", "https:", "//")):
                    self.remote_assets.append(a[key])
        if tag == "section" and a.get("class") == "question-section":
            self.section_count += 1
        if tag == "form":
            self.form_count += 1


CSS = """
:root { color-scheme:light; font-family:Arial,Tahoma,sans-serif; color:#17202a; background:#f2f4f6; }
* { box-sizing:border-box; }
body { margin:0; font-size:17px; line-height:1.7; }
main { width:min(920px,calc(100% - 32px)); margin:24px auto 60px; padding:32px 42px; background:white; border:1px solid #d8dde2; }
h1,h2,h3,legend { color:#000; }
h1 { font-size:29px; line-height:1.45; margin:0 0 8px; }
h2 { font-size:24px; line-height:1.45; margin:0 0 12px; }
h3 { font-size:18px; margin:12px 0 4px; }
p { margin:8px 0 14px; }
.version,.note,.reference,.small { font-size:14px; color:#47515b; }
.metadata { display:grid; grid-template-columns:1fr 1fr; gap:14px 20px; margin:20px 0; }
.metadata label { display:block; font-size:15px; }
.metadata .wide { grid-column:1 / -1; }
input[type=text],input[type=date],textarea { display:block; width:100%; font:inherit; font-size:16px; color:#17202a; background:white; border:1px solid #9ba5af; border-radius:5px; padding:8px 10px; margin-top:4px; }
textarea { resize:vertical; min-height:54px; line-height:1.55; }
.actions { display:flex; flex-wrap:wrap; gap:10px; margin:18px 0 12px; }
button,.file-label { font:inherit; font-size:15px; border:1px solid #145e63; border-radius:5px; padding:9px 16px; background:white; color:#145e63; cursor:pointer; text-align:center; }
button.primary { background:#145e63; color:white; }
button:focus-visible,input:focus-visible,textarea:focus-visible,.file-label:focus-within { outline:3px solid #548be0; outline-offset:2px; }
.file-label { display:inline-flex; align-items:center; }
.file-label input { position:absolute; width:1px; height:1px; overflow:hidden; opacity:0; }
.status { color:#145e63; min-height:1.7em; margin:4px 0; font-size:15px; }
.status.error { color:#a72323; }
.progress { font-weight:bold; }
.question-section { margin-top:34px; padding-top:22px; border-top:1px solid #cdd4da; }
fieldset { min-width:0; margin:20px 0 26px; padding:0; border:0; break-inside:avoid; page-break-inside:avoid; }
legend { float:none; padding:0; margin:0 0 6px; width:100%; font-size:18px; font-weight:bold; line-height:1.6; }
.qid { display:inline-block; direction:ltr; unicode-bidi:isolate; font-size:13px; font-weight:normal; color:#5b6570; margin-inline-end:9px; }
.option { display:flex; gap:9px; align-items:flex-start; padding:5px 0; cursor:pointer; }
.option input { width:20px; height:20px; flex:0 0 20px; margin:5px 0 0; accent-color:#145e63; }
.option-letter { font-weight:bold; min-width:16px; display:inline-block; }
.comment-label { display:block; margin-top:8px; font-size:14px; color:#47515b; }
.print-note { display:none; }
.reference { margin:0 0 5px; }
a { color:#145e63; overflow-wrap:anywhere; }
.legal { margin-top:34px; padding-top:24px; border-top:1px solid #cdd4da; }
.legal article { break-inside:avoid; page-break-inside:avoid; margin-bottom:20px; }
.signature { margin-top:30px; }
.signature p { margin:14px 0; }
@media(max-width:600px) {
 body { font-size:16px; }
 main { width:100%; margin:0; border:0; padding:22px 16px 40px; }
 h1 { font-size:25px; } h2 { font-size:21px; }
 .metadata { grid-template-columns:1fr; gap:12px; }
 .metadata .wide { grid-column:auto; }
 button,.file-label { flex:1 1 140px; }
}
@page { size:Letter portrait; margin:.65in .68in; }
@media print {
 :root,body { background:white; color:black; }
 body { font-size:11.5pt; line-height:1.45; }
 main { width:auto; margin:0; padding:0; border:0; }
 h1 { font-size:20pt; } h2 { font-size:15pt; } h3 { font-size:12pt; }
 .actions,.storage-notice,.status,.progress,.no-print { display:none !important; }
 .version,.note,.reference,.small { color:#333; font-size:9.5pt; }
 .metadata { margin:12px 0; gap:8px 18px; }
 .metadata label { font-size:10pt; }
 input[type=text],input[type=date],textarea { border:0; border-bottom:1px solid #b8b8b8; border-radius:0; padding:3px 0; font-size:10.5pt; min-height:24px; }
 textarea { display:none; }
 .print-note { display:block; white-space:pre-wrap; overflow-wrap:anywhere; min-height:24px; border-bottom:1px solid #b8b8b8; font-size:10.5pt; line-height:1.5; }
 .question-section { margin-top:20px; padding-top:14px; }
 h2,h3 { break-after:avoid; page-break-after:avoid; }
 fieldset { margin:13px 0 17px; }
 legend { font-size:11.5pt; line-height:1.5; }
 .option { padding:2px 0; gap:7px; }
 .option input { width:13px; height:13px; flex-basis:13px; margin-top:3px; accent-color:black; }
 .qid { font-size:9pt; }
 .comment-label { font-size:9pt; margin-top:4px; }
 a { color:black; text-decoration:underline; }
 .legal { break-before:page; page-break-before:always; }
 .legal article { margin-bottom:14px; }
}
"""


JS = r"""
(() => {
 'use strict';
 const META = __META__;
 const form = document.getElementById('questionnaire');
 const status = document.getElementById('status');
 const progress = document.getElementById('progress');
 const choices = new Set(['A','B','C','D']);
 const ids = new Set(META.questionIds);
 function message(text,error=false) { status.textContent=text; status.classList.toggle('error',error); }
 function updateProgress() {
   const count = form.querySelectorAll('input[type=radio]:checked').length;
   progress.textContent='أُجيب عن '+count+' من '+META.questionIds.length+' سؤالًا';
 }
 function readAnswers() {
   return META.questionIds.map(id => ({
     id,
     choice: form.querySelector('input[name="'+id+'"]:checked')?.value ?? null,
     note: document.getElementById('note-'+id).value.trim()
   }));
 }
 function showPrintedNote(id) {
   document.getElementById('print-note-'+id).textContent=document.getElementById('note-'+id).value;
 }
 document.getElementById('export-answers').addEventListener('click', () => {
   const data = {
     kind:'madar_leave_hr_questionnaire_answers', version:META.version,
     sourceSha256:META.sourceSha256, status:'draft', exportedAt:new Date().toISOString(),
     respondent:{name:document.getElementById('manager-name').value.trim(),
       date:document.getElementById('answer-date').value,
       policyReference:document.getElementById('policy-reference').value.trim()},
     answers:readAnswers()
   };
   const blob = new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json;charset=utf-8'});
   const url = URL.createObjectURL(blob);
   const a = document.createElement('a'); a.href=url;
   a.download='Madar_Leave_Answers_'+(data.respondent.date || new Date().toISOString().slice(0,10))+'.json';
   document.body.appendChild(a); a.click(); a.remove();
   setTimeout(()=>URL.revokeObjectURL(url),1000);
   message('جُهز ملف الإجابات للتنزيل. احتفظ به لاستكمال الإجابات أو تسليمها للمراجعة؛ حالته مسودة.');
 });
 function plain(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
 function exactKeys(value,allowed) { return plain(value) && Object.keys(value).every(key=>allowed.includes(key)); }
 function text(value,max) { return typeof value === 'string' && value.length <= max; }
 function validDate(value) {
   if (value==='') return true;
   if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
   const date = new Date(value+'T00:00:00Z');
   return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10)===value;
 }
 function validate(data) {
   if (!exactKeys(data,['kind','version','sourceSha256','status','exportedAt','respondent','answers']) ||
     data.kind!=='madar_leave_hr_questionnaire_answers' || data.version!==META.version ||
     data.sourceSha256!==META.sourceSha256 || data.status!=='draft' || !text(data.exportedAt,40) ||
     !exactKeys(data.respondent,['name','date','policyReference']) || !text(data.respondent.name,120) ||
     !text(data.respondent.date,10) || !validDate(data.respondent.date) || !text(data.respondent.policyReference,250) ||
     !Array.isArray(data.answers) || data.answers.length > META.questionIds.length) return false;
   const seen = new Set();
   for (const row of data.answers) {
     if (!exactKeys(row,['id','choice','note']) || !ids.has(row.id) || seen.has(row.id) ||
       !(row.choice===null || choices.has(row.choice)) || !text(row.note,4000)) return false;
     seen.add(row.id);
   }
   return true;
 }
 document.getElementById('import-answers').addEventListener('change', async event => {
   const file=event.target.files?.[0]; if (!file) return;
   try {
     if (file.size>META.questionIds.length*25000+16000) throw new Error('INVALID');
     const data=JSON.parse(await file.text());
     if (!validate(data)) throw new Error('INVALID');
     // Validation is complete before any current response changes. Import is
     // confined to form values; untrusted strings never become HTML or code.
     form.querySelectorAll('input[type=radio]').forEach(input=>{input.checked=false;});
     META.questionIds.forEach(id=>{document.getElementById('note-'+id).value=''; showPrintedNote(id);});
     document.getElementById('manager-name').value=data.respondent.name;
     document.getElementById('answer-date').value=data.respondent.date;
     document.getElementById('policy-reference').value=data.respondent.policyReference;
     for (const row of data.answers) {
       if (row.choice!==null) document.getElementById(row.id+'-'+row.choice).checked=true;
       document.getElementById('note-'+row.id).value=row.note;
       showPrintedNote(row.id);
     }
     updateProgress(); message('تم تحميل مسودة الإجابات المطابقة لهذه النسخة. راجعها ثم احفظ ملفًا جديدًا بعد التعديل.');
   } catch {
     message('تعذر تحميل الملف. اختر ملف إجابات JSON محفوظًا من هذه النسخة دون تغيير بنيته. بقيت الإجابات الحالية كما هي.',true);
   } finally { event.target.value=''; }
 });
 form.addEventListener('change', updateProgress);
 form.addEventListener('input', event=>{
   if (event.target instanceof HTMLTextAreaElement && event.target.id.startsWith('note-')) showPrintedNote(event.target.id.slice(5));
 });
 document.getElementById('print-form').addEventListener('click',()=>window.print());
 updateProgress();
})();
"""


def main():
    source = SOURCE.read_bytes()
    data = json.loads(source.decode("utf-8-sig"))
    anchors = {a["id"]: a for a in data.get("legalAnchors", [])}
    question_ids = []
    sections = []
    n = 0
    for section in data["sections"]:
        parts = [f'<section class="question-section" aria-labelledby="section-{esc(section["id"])}">',
                 f'<h2 id="section-{esc(section["id"])}">{esc(section["title"])}</h2>']
        if section.get("note"):
            parts.append(f'<p class="note">{esc(section["note"])}</p>')
        for question in section["questions"]:
            n += 1
            identifier = f"Q{n:03d}"
            question_ids.append(identifier)
            options = question["options"]
            assert len(options) == 4 and len(set(options)) == 4, identifier
            assert all(isinstance(v, str) and v.strip() for v in options), identifier
            parts.append(f'<fieldset id="question-{identifier}"><legend><span class="qid">{identifier}</span>{esc(question["text"])}</legend>')
            refs = question.get("ref", [])
            refs = [refs] if isinstance(refs, str) else refs
            assert all(ref in anchors for ref in refs), identifier
            if refs:
                links = "، ".join(f'<a href="#reference-{esc(ref)}">{esc(ref)}</a>' for ref in refs)
                parts.append(f'<p class="reference">مرجع المراجعة {links}</p>')
            if question.get("note"):
                parts.append(f'<p class="note">{esc(question["note"])}</p>')
            for letter, value, option in zip(LETTERS, VALUES, options):
                parts.append(f'<label class="option" for="{identifier}-{value}"><input type="radio" name="{identifier}" id="{identifier}-{value}" value="{value}"><span><span class="option-letter">{letter}</span> {esc(option)}</span></label>')
            parts.append(f'<label class="comment-label" for="note-{identifier}">ملاحظات أو رقم الملحق اختياري<textarea id="note-{identifier}" maxlength="4000" rows="1"></textarea></label><div id="print-note-{identifier}" class="print-note" aria-hidden="true"></div></fieldset>')
        parts.append("</section>")
        sections.append("\n".join(parts))
    source_hash = hashlib.sha256(source).hexdigest()
    meta = json.dumps({"version":data["version"], "sourceSha256":source_hash, "questionIds":question_ids},ensure_ascii=False).replace("<", "\\u003c")
    legal = ['<section class="legal" aria-labelledby="legal-heading"><h2 id="legal-heading">مراجع المراجعة النظامية</h2>',
             '<p>تُراجع الإجابات على النص النافذ ونطاق تطبيقه قبل اعتماد السياسة. لا يمثل اختيار إجابة اعتمادًا قانونيًا أو إذنًا بالبرمجة.</p>']
    for anchor in data.get("legalAnchors", []):
        assert anchor["url"].startswith("https://"), "Sources must use HTTPS"
        legal.append(f'<article id="reference-{esc(anchor["id"])}"><h3>{esc(anchor["id"])} {esc(anchor["title"])}</h3><p>{esc(anchor["text"])}</p><a href="{esc(anchor["url"])}" target="_blank" rel="noopener noreferrer">المصدر الرسمي {esc(anchor["title"])}</a></article>')
    legal.append("</section>")
    intro = "\n".join(f"<p>{esc(text)}</p>" for text in data["intro"])
    content = f'''<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>{esc(data["title"])}</title><style>{CSS}</style></head>
<body><main><header><h1>{esc(data["title"])}</h1><p class="version">الإصدار {esc(data["version"])} • تاريخ الإعداد {esc(data["date"])} • {n} سؤالًا في {len(sections)} محورًا</p>{intro}</header>
<form id="questionnaire" autocomplete="off">
<section aria-labelledby="metadata-heading"><h2 id="metadata-heading">بيانات مدير الشؤون الإدارية</h2><div class="metadata">
<label for="manager-name">اسم مدير الشؤون الإدارية<input type="text" id="manager-name" maxlength="120" autocomplete="off"></label>
<label for="answer-date">تاريخ الإجابة<input type="date" id="answer-date"></label>
<label for="policy-reference" class="wide">مرجع اللائحة أو السياسة اختياري<input type="text" id="policy-reference" maxlength="250" autocomplete="off"></label></div></section>
<div class="actions"><button type="button" id="export-answers" class="primary">حفظ ملف الإجابات JSON</button><label class="file-label">تحميل مسودة إجابات JSON<input type="file" id="import-answers" accept=".json,application/json" aria-label="تحميل مسودة إجابات JSON"></label><button type="button" id="print-form">طباعة الاستبيان</button></div>
<p class="small storage-notice">لا يرسل هذا الملف الإجابات إلى جهة خارجية ولا يحفظها في قاعدة بيانات أو تخزين المتصفح. تبقى في هذه الصفحة إلى أن تحفظ ملف الإجابات؛ قد تفقد التعديلات عند إغلاق الصفحة أو إعادة تحميلها. تحميل مسودة يستبدل الإجابات الظاهرة بعد التحقق من مطابقتها لهذه النسخة. احتفظ بنسختك السابقة أولًا.</p>
<p id="progress" class="progress" aria-live="polite"></p><p id="status" class="status" role="status" aria-live="polite"></p>
{''.join(sections)}
</form>{''.join(legal)}
<section class="signature"><h2>مراجعة الإجابات واعتمادها</h2><p>أعد الإجابات مدير الشؤون الإدارية الاسم ................................ التاريخ ................................</p><p>راجعها المسؤول المختص الاسم ................................ التاريخ ................................</p><p>اعتمدها صاحب الصلاحية الاسم ................................ التاريخ ................................</p><p class="small">ملف الإجابات المحفوظ مسودة متطلبات. تُحسم الإجابات الناقصة والتعارضات وتُثبت السياسة والأمثلة في خطة مدار قبل البرمجة. اختيار ميزة إضافية يسجل احتياجًا ويحتاج ضبط نطاقه قبل تنفيذها.</p></section>
</main><script>{JS.replace('__META__',meta)}</script></body></html>
'''
    path = HERE / "Madar_Leave_Permissions_Questionnaire_AR.html"
    path.write_text(content, encoding="utf-8")
    parser = FormParser()
    parser.feed(content)
    assert len(parser.groups) == n and all(values == list(VALUES) for values in parser.groups.values())
    assert parser.preselected == 0
    assert not parser.remote_assets
    assert parser.section_count == len(sections)
    assert parser.form_count == 1
    # Static safeguard: all execution is local browser form handling. Source
    # hyperlinks are explicit user navigation, not automatically loaded assets.
    assert not re.search(r"\b(?:fetch|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon)\b", JS)
    report = {"source":"outputs/leave-questionnaire/questionnaire.json", "sourceSha256":source_hash,
              "html":"outputs/leave-questionnaire/"+path.name, "htmlSha256":hashlib.sha256(path.read_bytes()).hexdigest(),
              "questionCount":n, "sectionCount":len(sections), "radioCount":sum(map(len,parser.groups.values())),
              "radioGroups":len(parser.groups), "exactlyFourOptionsPerQuestion":True, "singleSelectionNativeRadioGroups":True,
              "preselectedAnswers":0, "externalAssets":[], "networkOrStorageCode":False,
              "exportFormat":{"kind":"madar_leave_hr_questionnaire_answers","status":"draft","version":data["version"],"sourceHashRequired":True},
              "staticValidationPassed":True, "browserVerification":"pending_root_review"}
    (HERE/"questionnaire-html-qa.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({"questions":n,"sections":len(sections),"radioCount":report["radioCount"],"groups":len(parser.groups),"staticValidationPassed":True}))


if __name__ == "__main__":
    main()
