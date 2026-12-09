"""Build the Arabic HR questionnaire from its reviewed JSON source.

Artifact tooling only. Does not import the application, access a database,
install dependencies, or select answers. Run with the bundled Python runtime.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import unicodedata
from pathlib import Path
from zipfile import ZipFile

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn, nsmap
from docx.shared import Inches, Pt, RGBColor
from docx.opc.constants import RELATIONSHIP_TYPE as RT


ROOT = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent
LABELS = ("أ", "ب", "ج", "د")
W14 = "http://schemas.microsoft.com/office/word/2010/wordml"
nsmap.setdefault("w14", W14)


def heading_text(value: str) -> str:
    """Headings contain letters, numbers and spaces only, per document skill."""
    return re.sub(r"\s+", " ", "".join(" " if unicodedata.category(c).startswith("P") else c for c in value)).strip()


def bool_prop(parent, name: str, value: bool = True):
    element = parent.find(qn(name))
    if element is None:
        element = OxmlElement(name)
        parent.append(element)
    element.set(qn("w:val"), "1" if value else "0")
    return element


def font_run(run, *, size: float = 11.5, bold: bool = False, rtl: bool = True):
    run.font.name = "Arial"
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = RGBColor(0, 0, 0)
    rpr = run._r.get_or_add_rPr()
    fonts = rpr.find(qn("w:rFonts"))
    if fonts is None:
        fonts = OxmlElement("w:rFonts")
        rpr.insert(0, fonts)
    for attribute in ("ascii", "hAnsi", "cs", "eastAsia"):
        fonts.set(qn("w:" + attribute), "Arial")
    bool_prop(rpr, "w:rtl", rtl)
    bool_prop(rpr, "w:bCs", bold)
    sz_cs = OxmlElement("w:szCs")
    sz_cs.set(qn("w:val"), str(round(size * 2)))
    rpr.append(sz_cs)
    lang = OxmlElement("w:lang")
    lang.set(qn("w:val"), "ar-SA")
    lang.set(qn("w:bidi"), "ar-SA")
    rpr.append(lang)
    return run


def rtl_paragraph(paragraph, *, keep_next: bool = False, after: float = 0, before: float = 0):
    paragraph.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    props = paragraph._p.get_or_add_pPr()
    bool_prop(props, "w:bidi")
    paragraph.paragraph_format.keep_with_next = keep_next
    paragraph.paragraph_format.keep_together = True
    paragraph.paragraph_format.widow_control = True
    paragraph.paragraph_format.line_spacing = 1.1
    paragraph.paragraph_format.space_after = Pt(after)
    paragraph.paragraph_format.space_before = Pt(before)
    return paragraph


def add_paragraph(document, text: str, *, size: float = 11.5, bold: bool = False,
                  keep_next: bool = False, before: float = 0, after: float = 4):
    p = rtl_paragraph(document.add_paragraph(), keep_next=keep_next, before=before, after=after)
    font_run(p.add_run(text), size=size, bold=bold)
    return p


def add_heading(document, text: str, level: int = 1):
    p = document.add_paragraph(style="Title" if level == 0 else f"Heading {level}")
    rtl_paragraph(p, keep_next=True, before=0 if level == 0 else 12, after=8)
    font_run(p.add_run(heading_text(text)), size=22 if level == 0 else 15 if level == 1 else 12.5, bold=True)
    return p


def checkbox(paragraph, question_id: str, option_index: int):
    """A native, unchecked Word checkbox content control for each option."""
    sdt = OxmlElement("w:sdt")
    pr = OxmlElement("w:sdtPr")
    alias = OxmlElement("w:alias")
    alias.set(qn("w:val"), f"{question_id} الخيار {LABELS[option_index]}")
    tag = OxmlElement("w:tag")
    tag.set(qn("w:val"), f"{question_id}_{option_index + 1}")
    identifier = OxmlElement("w:id")
    identifier.set(qn("w:val"), str(10000 + int(question_id[1:]) * 4 + option_index))
    check = OxmlElement("w14:checkbox")
    checked = OxmlElement("w14:checked")
    checked.set(qn("w14:val"), "0")
    checked_state = OxmlElement("w14:checkedState")
    checked_state.set(qn("w14:val"), "2612")
    checked_state.set(qn("w14:font"), "Segoe UI Symbol")
    unchecked_state = OxmlElement("w14:uncheckedState")
    unchecked_state.set(qn("w14:val"), "2610")
    unchecked_state.set(qn("w14:font"), "Segoe UI Symbol")
    check.extend((checked, checked_state, unchecked_state))
    pr.extend((alias, tag, identifier, check))
    content = OxmlElement("w:sdtContent")
    run = OxmlElement("w:r")
    rpr = OxmlElement("w:rPr")
    fonts = OxmlElement("w:rFonts")
    for attribute in ("ascii", "hAnsi", "cs", "eastAsia"):
        fonts.set(qn("w:" + attribute), "Segoe UI Symbol")
    rpr.append(fonts)
    size = OxmlElement("w:sz")
    size.set(qn("w:val"), "24")
    rpr.append(size)
    run.append(rpr)
    text = OxmlElement("w:t")
    text.text = "☐"
    run.append(text)
    content.append(run)
    sdt.extend((pr, content))
    paragraph._p.append(sdt)


def add_hyperlink(paragraph, text: str, url: str):
    relation = paragraph.part.relate_to(url, RT.HYPERLINK, is_external=True)
    link = OxmlElement("w:hyperlink")
    link.set(qn("r:id"), relation)
    run = OxmlElement("w:r")
    rpr = OxmlElement("w:rPr")
    fonts = OxmlElement("w:rFonts")
    for attribute in ("ascii", "hAnsi", "cs"):
        fonts.set(qn("w:" + attribute), "Arial")
    rpr.append(fonts)
    size = OxmlElement("w:sz")
    size.set(qn("w:val"), "22")
    rpr.append(size)
    bool_prop(rpr, "w:rtl")
    underline = OxmlElement("w:u")
    underline.set(qn("w:val"), "single")
    rpr.append(underline)
    run.append(rpr)
    t = OxmlElement("w:t")
    t.text = text
    run.append(t)
    link.append(run)
    paragraph._p.append(link)


def configure(document):
    section = document.sections[0]
    section.page_width = Inches(8.5)
    section.page_height = Inches(11)
    section.top_margin = Inches(.65)
    section.bottom_margin = Inches(.65)
    section.left_margin = Inches(.68)
    section.right_margin = Inches(.68)
    section.header_distance = Inches(.25)
    section.footer_distance = Inches(.25)
    for name in ("Normal", "Title", "Subtitle", "Heading 1", "Heading 2", "Heading 3"):
        style = document.styles[name]
        style.font.name = "Arial"
        style.font.color.rgb = RGBColor(0, 0, 0)
        style.font.size = Pt(11.5 if name == "Normal" else 15)
        props = style.element.get_or_add_pPr()
        bool_prop(props, "w:bidi")
        for border in list(props.findall(qn("w:pBdr"))):
            props.remove(border)
        rpr = style.element.get_or_add_rPr()
        for tag in ("w:color", "w:u"):
            for element in list(rpr.findall(qn(tag))):
                rpr.remove(element)
        color = OxmlElement("w:color")
        color.set(qn("w:val"), "000000")
        rpr.append(color)
        fonts = rpr.find(qn("w:rFonts"))
        if fonts is None:
            fonts = OxmlElement("w:rFonts")
            rpr.append(fonts)
        for attribute in ("ascii", "hAnsi", "cs", "eastAsia"):
            fonts.set(qn("w:" + attribute), "Arial")
        for attr in ("asciiTheme", "hAnsiTheme", "cstheme", "eastAsiaTheme"):
            fonts.attrib.pop(qn("w:" + attr), None)
    header = rtl_paragraph(section.header.paragraphs[0])
    font_run(header.add_run("مدار   |   استبيان الإجازات والاستئذانات"), size=9)
    footer = rtl_paragraph(section.footer.paragraphs[0])
    footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    font_run(footer.add_run("متطلبات قيد المراجعة   •   صفحة "), size=9)
    field = OxmlElement("w:fldSimple")
    field.set(qn("w:instr"), "PAGE")
    footer._p.append(field)
    document.core_properties.title = "استبيان متطلبات الإجازات والاستئذانات في مدار"
    document.core_properties.subject = "M1-05 متطلبات الإجازات والموافقات قبل البرمجة"
    document.core_properties.author = "مدار"
    document.core_properties.keywords = "مدار، الإجازات، الاستئذانات، استبيان"


def validate(data: dict):
    assert isinstance(data.get("sections"), list) and data["sections"], "No sections"
    anchors = {str(a["id"]): a for a in data.get("legalAnchors", [])}
    total = 0
    for section in data["sections"]:
        assert section.get("title") and section.get("questions"), "Empty section"
        for question in section["questions"]:
            options = question.get("options")
            assert isinstance(options, list) and len(options) == 4, "Every question needs exactly four options"
            assert all(isinstance(v, str) and v.strip() for v in options), "Empty option"
            assert len({v.strip() for v in options}) == 4, "Repeated options"
            assert question.get("text"), "Empty question"
            references = question.get("ref", [])
            if isinstance(references, str):
                references = [references]
            assert all(r in anchors for r in references), f"Unknown legal reference {references}"
            total += 1
    return total


def make_markdown(data: dict):
    lines = [f"# {data['title']}", "", f"الإصدار {data.get('version', '1.0')} — تاريخ الإعداد {data.get('date', '2026-12-02')}", ""]
    for paragraph in data.get("intro", []):
        lines.extend([paragraph, ""])
    lines.extend(["المجيب: مدير الشؤون الإدارية. الاسم: ................................  التاريخ: ................................", "", "مرجع اللائحة الداخلية: ................................  مراجع الإجابات وصفته: ................................", "", "اختر خيارًا واحدًا فقط لكل سؤال. الملاحظات اختيارية لتوضيح السياسة أو رقم الملحق. لا توجد إجابات محددة مسبقًا.", ""])
    records = []
    for section in data["sections"]:
        lines.extend([f"## {section['title']}", ""])
        if section.get("note"):
            lines.extend([section["note"], ""])
        for question in section["questions"]:
            identifier = f"Q{len(records) + 1:03d}"
            lines.extend([f"### {identifier} {question['text']}", ""])
            refs = question.get("ref", [])
            refs = [refs] if isinstance(refs, str) else refs
            line = question.get("note", "")
            if refs:
                line += ("  " if line else "") + "مرجع المراجعة " + "، ".join(refs)
            if line:
                lines.extend([line, ""])
            for label, option in zip(LABELS, question["options"]):
                lines.append(f"- [ ] {label} — {option}")
            lines.extend(["", "ملاحظات أو رقم الملحق: ................................................................................", ""])
            records.append({"id": identifier, "section": section.get("id", section["title"]), "options": 4})
    if data.get("legalAnchors"):
        lines.extend(["## مراجع المراجعة النظامية", "", "تُراجع الإجابات على النص النافذ ونطاق تطبيقه قبل اعتماد السياسة.", ""])
        for anchor in data["legalAnchors"]:
            lines.extend([f"### {anchor['id']} {anchor['title']}", "", anchor["text"], "", f"[المصدر الرسمي]({anchor['url']})", ""])
    lines.extend(["## اعتماد الإجابات", "", "أعد الإجابات مدير الشؤون الإدارية: ................................  التاريخ: ................................", "", "راجعها المسؤول المختص: ................................  التاريخ: ................................", "", "اعتمدها صاحب الصلاحية: ................................  التاريخ: ................................", "", "تُراجع الإجابات غير المحسومة والتعارضات أولًا، ثم تتحول الإجابات المعتمدة إلى متطلبات وسياسة وأمثلة قبول موثقة في خطة مدار. اختيار وظيفة اختيارية هنا يسجل احتياجًا ولا يمثل موافقة تلقائية على توسيع التنفيذ.", ""])
    return "\n".join(lines).rstrip() + "\n", records


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, default=OUT / "questionnaire.json")
    parser.add_argument("--markdown-only", action="store_true", help="Write and validate the Markdown reference only; do not create, read, or validate DOCX.")
    args = parser.parse_args()
    data = json.loads(args.source.read_text(encoding="utf-8-sig"))
    expected = validate(data)
    OUT.mkdir(parents=True, exist_ok=True)
    markdown, records = make_markdown(data)
    md_path = ROOT / "docs" / "LEAVE_HR_QUESTIONNAIRE_AR.md"
    assert len(re.findall(r"^### Q\d{3}\b", markdown, re.M)) == expected
    assert len(re.findall(r"^- \[ \] ", markdown, re.M)) == expected * 4
    assert [record["id"] for record in records] == [f"Q{i:03d}" for i in range(1, expected + 1)]
    md_path.write_text(markdown, encoding="utf-8")
    if args.markdown_only:
        metadata = {"mode": "markdown_only", "source": str(args.source.relative_to(ROOT)).replace("\\", "/"),
                    "sourceSha256": hashlib.sha256(args.source.read_bytes()).hexdigest(),
                    "questionCount": expected, "sectionCount": len(data["sections"]), "optionCount": expected * 4,
                    "allQuestionsHaveExactlyFourOptions": True, "preselectedAnswers": 0,
                    "questionIds": [record["id"] for record in records],
                    "markdown": str(md_path.relative_to(ROOT)).replace("\\", "/"),
                    "markdownSha256": hashlib.sha256(md_path.read_bytes()).hexdigest(),
                    "structuralValidationPassed": True}
        (OUT / "questionnaire-markdown-qa.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(json.dumps({"mode": "markdown_only", "questions": expected, "sections": len(data["sections"]), "options": expected * 4, "structuralValidationPassed": True}))
        return
    doc = Document()
    configure(doc)
    add_heading(doc, data["title"], 0)
    add_paragraph(doc, f"الإصدار {data.get('version', '1.0')}   •   تاريخ الإعداد {data.get('date', '2026-12-02')}", size=10.5)
    for paragraph in data.get("intro", []):
        add_paragraph(doc, paragraph)
    add_heading(doc, "بيانات تعبئة الاستبيان", 2)
    for line in ("المجيب  مدير الشؤون الإدارية     الاسم  ........................................................",
                 "تاريخ الإجابة  ................................   مرجع اللائحة الداخلية  ................................",
                 "اسم مراجع الإجابات وصفته  ................................................................"):
        add_paragraph(doc, line, size=11, after=5)
    add_paragraph(doc, "طريقة الإجابة: اختر مربعًا واحدًا فقط تحت كل سؤال. يمكن تحديد مربع الاختيار داخل Word، أو وضع علامة عند الطباعة. اكتب في الملاحظات رقم الملحق إذا اختلفت السياسة حسب الفئة أو احتاجت الإجابة تفصيلًا. الأسئلة المشروطة تُجاب وفق شرطها، وما لم يُحسم يبقى للمراجعة ولا يتحول إلى افتراض برمجي.", size=11)
    doc.add_page_break()

    count = 0
    for section in data["sections"]:
        add_heading(doc, section["title"], 1)
        if section.get("note"):
            add_paragraph(doc, section["note"], size=10.5, keep_next=True, after=7)
        for question in section["questions"]:
            count += 1
            identifier = f"Q{count:03d}"
            p = rtl_paragraph(doc.add_paragraph(), keep_next=True, before=5, after=3)
            font_run(p.add_run(identifier + "  "), bold=True, rtl=False)
            font_run(p.add_run(question["text"]), bold=True)
            refs = question.get("ref", [])
            refs = [refs] if isinstance(refs, str) else refs
            if question.get("note") or refs:
                line = question.get("note", "")
                if refs:
                    line += ("  " if line else "") + "مرجع المراجعة " + "، ".join(refs)
                add_paragraph(doc, line, size=10, keep_next=True, after=2)
            for i, option in enumerate(question["options"]):
                p = rtl_paragraph(doc.add_paragraph(), keep_next=True, after=1)
                p.paragraph_format.right_indent = Inches(.1)
                checkbox(p, identifier, i)
                font_run(p.add_run("  " + LABELS[i] + "  " + option), size=11.5)
            add_paragraph(doc, "ملاحظات أو رقم الملحق  ................................................................................", size=10, after=6)
    if data.get("legalAnchors"):
        doc.add_page_break()
        add_heading(doc, "مراجع المراجعة النظامية", 1)
        add_paragraph(doc, "هذه المراجع توضح الأساس الذي تراجع عليه الإجابات. اختيار الإجابة لا يجيز الانتقاص من حق نظامي، وتُراجع قابلية تطبيق النص على المنشأة والعامل قبل اعتماد السياسة.", size=11)
        for anchor in data["legalAnchors"]:
            add_heading(doc, f"{anchor['id']} {anchor['title']}", 2)
            add_paragraph(doc, anchor["text"], size=11, after=3)
            p = rtl_paragraph(doc.add_paragraph(), after=7)
            add_hyperlink(p, "المصدر الرسمي " + anchor["title"], anchor["url"])
    add_heading(doc, "اعتماد الإجابات", 1)
    for line in ("أُعدت الإجابات بواسطة  ................................  التاريخ  ................................",
                 "راجعها المسؤول المختص  ................................  التاريخ  ................................",
                 "اعتمدها صاحب الصلاحية  ................................  التاريخ  ................................"):
        add_paragraph(doc, line, after=8)
    add_paragraph(doc, "تُراجع الإجابات غير المحسومة والتعارضات أولًا، ثم تتحول الإجابات المعتمدة إلى متطلبات وسياسة وأمثلة قبول موثقة في خطة مدار. اختيار وظيفة اختيارية هنا يسجل احتياجًا ولا يمثل موافقة تلقائية على توسيع التنفيذ.", size=11)

    docx_path = OUT / "Madar_Leave_Permissions_Questionnaire_AR.docx"
    doc.save(docx_path)
    with ZipFile(docx_path) as archive:
        bad = archive.testzip()
        assert bad is None, f"Invalid ZIP member {bad}"
        xml = archive.read("word/document.xml").decode("utf-8")
        assert xml.count("<w14:checkbox>") == expected * 4, "Checkbox count mismatch"
        assert xml.count('<w14:checked w14:val="0"') == expected * 4, "A checkbox was preselected"
        assert all(identifier in xml for identifier in (r["id"] for r in records)), "Missing question ID"
    markdown = md_path.read_text(encoding="utf-8")
    assert len(re.findall(r"^### Q\d{3}\b", markdown, re.M)) == expected
    assert len(re.findall(r"^- \[ \] ", markdown, re.M)) == expected * 4
    metadata = {
        "source": str(args.source.relative_to(ROOT)).replace("\\", "/"),
        "sourceSha256": hashlib.sha256(args.source.read_bytes()).hexdigest(),
        "questionCount": count,
        "sectionCount": len(data["sections"]),
        "checkboxCount": count * 4,
        "allQuestionsHaveExactlyFourOptions": True,
        "preselectedAnswers": 0,
        "questionIds": [r["id"] for r in records],
        "docx": str(docx_path.relative_to(ROOT)).replace("\\", "/"),
        "docxSha256": hashlib.sha256(docx_path.read_bytes()).hexdigest(),
        "markdown": str(md_path.relative_to(ROOT)).replace("\\", "/"),
        "wordFormat": {"page": "Letter portrait", "bodyFont": "Arial", "bodyPt": 11.5, "direction": "RTL", "nativeCheckboxes": True},
        "structuralValidationPassed": True,
        "visualRenderInspection": "pending_root_review",
    }
    (OUT / "questionnaire-build-qa.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"questions": count, "sections": len(data["sections"]), "checkboxes": count * 4, "structuralValidationPassed": True}, ensure_ascii=False))


if __name__ == "__main__":
    main()
