# -*- coding: utf-8 -*-
"""create_task 部署验收冒烟：把当前会话收尾工作建为任务（PRD-2026-003 验收项 1）"""
import json, urllib.request, os

with open('config.json', encoding='utf-8') as f:
    token = json.load(f)['token']

sid = os.environ.get('PI_SESSION_ID', '')[:12]
payload = {
    "jsonrpc": "2.0", "id": 4, "method": "tools/call",
    "params": {"name": "create_task", "arguments": {
        "name": "V3任务实体验收封板",
        "project": "pkb-mcp 服务",
        "sections": {
            "目标": "完成 PRD-2026-003 任务实体的真实验收与版本封板（tag v0.5.0）",
            "当前进展": "编码 475f019 已部署上线（PID 16292），12 工具在线，155/155 测试全绿，AC-001~021 全 Pass；本任务即 create_task 部署后首条真实调用（验收项 1）",
            "下一步": "用户真实验收四工具与手建文件兼容；通过后封板 tag 并收尾 manifest/项目地图",
            "备注": f"来源会话：pi 产品会话 {sid}（PRD-2026-003 全流程：编写→评分 100/100→tech-design 评审→编码→部署）"
        }
    }}
}
req = urllib.request.Request(
    'http://127.0.0.1:8642/mcp',
    data=json.dumps(payload).encode('utf-8'),
    headers={
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + token,
        'Accept': 'application/json, text/event-stream',
    })
raw = urllib.request.urlopen(req, timeout=8).read().decode('utf-8')
lines = [l for l in raw.split('\n') if l.startswith('data:')]
d = json.loads(lines[-1][5:].strip() if lines else raw)
r = d['result']
print('isError =', r.get('isError'))
print(r['content'][0]['text'][:250])
