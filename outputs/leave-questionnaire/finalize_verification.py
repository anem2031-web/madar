"""Record questionnaire artifact checks without touching Madar runtime or databases."""
import hashlib
import json
from pathlib import Path

here = Path(__file__).resolve().parent
repo = here.parents[1]
qa = json.loads((here/'questionnaire-html-qa.json').read_text(encoding='utf-8'))
mdqa = json.loads((here/'questionnaire-markdown-qa.json').read_text(encoding='utf-8'))
data = json.loads((here/'questionnaire.json').read_text(encoding='utf-8'))
report = {
 'followUp':'C-264','dateRiyadh':'2026-12-02','purpose':'M1-05 requirements collection only',
 'recipient':'مدير الشؤون الإدارية','questionCount':122,'sectionCount':16,'choicesPerQuestion':4,
 'radioCount':488,'preselectedAnswers':0,
 'finalHtml':qa['html'],'finalHtmlSha256':qa['htmlSha256'],'finalSourceSha256':qa['sourceSha256'],
 'markdown':'docs/LEAVE_HR_QUESTIONNAIRE_AR.md','markdownSha256':hashlib.sha256((repo/'docs/LEAVE_HR_QUESTIONNAIRE_AR.md').read_bytes()).hexdigest(),
 'structuralChecks':{'html':qa['staticValidationPassed'],'markdown':mdqa['structuralValidationPassed'],'sourceCounts':sum(len(s['questions']) for s in data['sections'])==122},
 'legalResearch':{'officialOnly':True,'notes':12,'dateRiyadh':'2026-12-02','sources':list(dict.fromkeys(a['url'] for a in data['legalAnchors'])),
  'scope':'HRSD current web articles, published consolidated Labour Law 2025-11 and executive regulations 2025-04. Applicability and company policy still require review; not a complete legislative scan for every sector.'},
 'browserVerification':{'method':'CUA','origin':'http://127.0.0.1:4364','environment':'isolated questionnaire artifact',
  'interactionSourceSha256':'9afe3e0d6d97dd1025ce6e50e5a7f1217bc6b01cd7abeedc6351382384f7a409',
  'casesPassed':['122 groups and 488 radios, initially zero selected','Q001 A then B leaves exactly B selected','optional synthetic note accepted','export creates draft JSON with source hash','reload then matching import restores B and note','Arabic RTL 390 document375 no overflow','last question and references readable at320 document305'],
  'finalRebuildDifference':'Removed one conversational sentence from introduction only; no question, option, ID or HTML behaviour changed. Final structural checks rerun.',
  'syntheticOnly':True,'testDownloadMovedToQa':True,'temporaryTabClosed':True,'viewportReset':True,'serverStopped':True,
  'notExercised':['physical device printing','invalid-file import UI','all printer page breaks']},
 'wordDraft':{'status':'archived_not_delivered_unverified','archive':'outputs/leave-questionnaire/qa/DRAFT_UNVERIFIED_114_QUESTIONS.docx','reason':'Canonical renderer missing LibreOffice; native Word automation unstable. No DOCX layout or rendering success claimed. Final deliverables are HTML and Markdown.','legacyDraftQuestions':114},
 'productCodeChanged':False,'databaseAccess':False,'sqlOrMigrations':False,'accountsOrPermissionsChanged':False,
 'deploymentRequired':False,'productTestsRepeated':False,'policyAnswersReceived':False,'policyApproved':False,
 'pending':'Director answers; review missing/conflicting answers; approve policy and acceptance examples before implementation.'
}
assert report['structuralChecks']['html'] and report['structuralChecks']['markdown'] and report['structuralChecks']['sourceCounts']
(repo/'docs/LEAVE_QUESTIONNAIRE_VERIFICATION.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
qa['browserVerification']={'report':'docs/LEAVE_QUESTIONNAIRE_VERIFICATION.json','passedWithinRecordedScope':True}
(here/'questionnaire-html-qa.json').write_text(json.dumps(qa,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'questionCount':122,'sectionCount':16,'sourceSha256':qa['sourceSha256'],'passedWithinRecordedScope':True}))
