"""Merge authored sections and run structural checks for the HR document only."""
import json
from pathlib import Path
from collections import Counter

root = Path(__file__).resolve().parent
data = json.loads((root/'core-questions.json').read_text(encoding='utf-8'))
extra = json.loads((root/'workflow-questions.json').read_text(encoding='utf-8-sig'))
if isinstance(extra, dict): extra = extra['sections']
data['sections'] = data['sections'][:-1] + extra + data['sections'][-1:]
seen = set()
for s in data['sections']:
    assert s['id'] not in seen
    seen.add(s['id'])
    for item in s['questions']:
        assert len(item['options']) == 4 and len(set(item['options'])) == 4
        assert all(isinstance(option, str) and option.strip() for option in item['options'])
(root/'questionnaire.json').write_text(json.dumps(data, ensure_ascii=False, indent=2)+'\n',encoding='utf-8')
words = Counter()
for anchor in data['legalAnchors']:
    words[anchor['url']] += len(anchor['text'].split())
print(json.dumps({'sections':len(data['sections']),'questions':sum(len(s['questions']) for s in data['sections']),
                  'legalAnchorWordCountsBySource':dict(words)},ensure_ascii=False))
