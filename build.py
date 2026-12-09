# Gera public/index.html a partir de app.template.html + dados das frases (data.json)
import json,pathlib
d=pathlib.Path(__file__).parent
data=json.loads((d/'data.json').read_text(encoding='utf-8'))
tag='<script id="data" type="application/json">'+json.dumps(data,ensure_ascii=False).replace('<','\\u003c')+'</script>'
(d/'public/index.html').write_text((d/'app.template.html').read_text(encoding='utf-8').replace('<!--DATA-->',tag),encoding='utf-8')
print('ok')
