"""Capability manifest: the single source of truth for what the AI may do here.

Every entry is intent-shaped (what the user wants), not transport-shaped (a raw
endpoint). The manifest drives tool exposure, argument validation, audit fields
and the human-facing docs, so adding a feature means adding one entry here plus
one handler in ``control/handlers.py``.

Tiers
-----
T0  read only, no approval
T1  reversible write, approval inheritable from the session switch
T2  destructive / irreversible, always dry-run then commit (never auto-approved)
"""
from __future__ import annotations

import hashlib
import json
from typing import Any

MANIFEST_VERSION = "1.4.0"

_TASK_ID = {"type": "integer", "minimum": 1}
_IDENTITY_ID = {"type": "integer", "minimum": 1}
_TEXT_120 = {"type": "string", "minLength": 1, "maxLength": 120}


def _schema(**properties: Any) -> dict:
    required = sorted(key for key, value in properties.items() if not value.get("optional"))
    cleaned = {
        key: {k: v for k, v in value.items() if k != "optional"}
        for key, value in properties.items()
    }
    return {
        "type": "object",
        "properties": cleaned,
        "required": required,
        "additionalProperties": False,
    }


CAPABILITIES: list[dict] = [
    # ---------------------------------------------------------------- discovery
    {
        "name": "workbench.search_capabilities",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "按关键词查找工作台能力（动作）。",
        "when": "不确定是否有某个动作、或用户要求去做的事不在当前工具列表里时先查一次。",
        "when_not": "已经知道要调用哪个能力时不要空查。",
        "params": _schema(query={"type": "string", "maxLength": 60, "optional": True}),
        "returns": "{capabilities:[{name,tier,summary,params}]}（不传 query 返回全部能力清单）",
    },
    {
        "name": "workbench.get_context",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "读取工作台当前状态：用户、身份、任务概览、模块、设置。",
        "when": "每一轮开始需要知道‘身体’现在什么状态时调用一次即可。",
        "when_not": "同一轮内不要重复调用，它反映的是快照。",
        "params": _schema(task_limit={"type": "integer", "minimum": 1, "maximum": 50, "optional": True}),
        "returns": "{now,presence,identities,open_tasks,task_counts,modules,settings,latest_event_id}",
    },
    {
        "name": "workbench.get_presence",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "读取用户此刻是否在工作台前，以及他正在看哪个页面。",
        "when": "要决定现在该不该打扰用户、消息该等还是该发、要不要问一句时调用。",
        "when_not": "只是看任务或身份状态时用 get_context，不必单独调它。",
        "params": _schema(),
        "returns": "{present:bool,sessions:[{view,identity_id,idle_seconds,visible,age_seconds,active}]}（心跳超过 120 秒即视为不在）",
    },
    {
        "name": "workbench.get_body",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "读取这副身体（工作台）的稳定画像：模块、身份、任务规模、作息、禁忌目录。",
        "when": "新会话开局想一次记住这个工作台是什么样、或个人记忆里需要长期事实时调用；也能用 digest 判断身体是否变过。",
        "when_not": "要的是此刻在做什么（任务列表、用户在不在）时用 get_context / get_presence。",
        "params": _schema(),
        "returns": "{body:{modules,identities,scale{identities,open_tasks,done_tasks,overdue_tasks}},rhythm{active_hours_local,utc_offset_hours,busiest_events,sample_events},taboos:[path],digest,summary}（整体 ≤500 token）",
    },
    {
        "name": "workbench.get_events",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "读取工作台自上次数到的事件（谁改了什么），含用户手动做的改动。",
        "when": "开工前想先知道这段空档里发生了什么、或要确认自己上一步的改动是否被用户改回来了。",
        "when_not": "要的是当前状态快照而不是变化过程时用 get_context。",
        "params": _schema(
            since_id={
                "type": "integer",
                "minimum": 0,
                "optional": True,
                "description": "上次拿到的 next_since；不传则从最早还没被裁掉的事件开始",
            },
            limit={"type": "integer", "minimum": 1, "maximum": 200, "optional": True},
            kinds={
                "type": "string",
                "optional": True,
                "description": "逗号分隔的事件前缀，如 task. 或 task.created,notification.",
            },
        ),
        "returns": "{events:[{id,ts,kind,entity,entity_id,source,actor,payload}],next_since:int,has_more:bool,latest_id:int}",
    },
    {
        "name": "workbench.list_modules",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "列出已安装的模块（身份/学习者/工作者等）。",
        "when": "需要知道有哪些模块可用、或要按模块分组时。",
        "when_not": "已经拿到 get_context 结果时不必单独调用。",
        "params": _schema(),
        "returns": "{modules:[{id,name,kind,description}]}",
    },
    {
        "name": "workbench.list_identities",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "列出身份（每个身份有自己的目标与任务）。",
        "when": "创建任务前需要确定 identity_id 时。",
        "when_not": "用户没有指定身份且只有一个身份时可省。",
        "params": _schema(),
        "returns": "{identities:[{id,name,weekly_goal,module_id}]}",
    },
    {
        "name": "workbench.list_tasks",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "列出任务，可按身份、完成状态过滤。",
        "when": "用户询问待办、进度、今天要做什么时。",
        "when_not": "用户要求‘直接建好’时先建再报，不要先列。",
        "params": _schema(
            identity_id={**_IDENTITY_ID, "optional": True},
            done={"type": "boolean", "optional": True},
            limit={"type": "integer", "minimum": 1, "maximum": 100, "optional": True},
        ),
        "returns": "{tasks:[{id,identity_id,title,due_at,done}],total}",
    },
    # ------------------------------------------------------- customer archive
    {
        "name": "workbench.customers_tree",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "读取某身份的客户分组树（自由层级，如 5栋/3楼/404）。",
        "when": "需要知道客户分组结构、或要把客户归到某个分组时。",
        "when_not": "只是搜客户时用 customers_search 即可。",
        "params": _schema(identity_id=_IDENTITY_ID),
        "returns": "{nodes:[{id,parent_id,name,customer_count}]}",
    },
    {
        "name": "workbench.customers_fields",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "列出某身份客户档案的自定义字段（含类型 text/select 与选项）。",
        "when": "添加客户前要知道有哪些字段、字段类型和可选项时。",
        "when_not": "只是查客户时不用。",
        "params": _schema(identity_id=_IDENTITY_ID),
        "returns": "{fields:[{id,name,type,options}]}",
    },
    {
        "name": "workbench.customers_search",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "按关键词搜客户（姓名/电话/字段值/备注），返回节点路径+字段+备注。",
        "when": "用户问某个客户的情况、或要快速找客户时。",
        "when_not": "不要拿它当全量列表用。",
        "params": _schema(
            identity_id=_IDENTITY_ID,
            query={"type": "string", "minLength": 1, "maxLength": 60},
            limit={"type": "integer", "minimum": 1, "maximum": 50, "optional": True},
        ),
        "returns": "{results:[{name,phone,fields,note,path}]}",
    },
    {
        "name": "workbench.customers_list",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "列出客户，可按分组过滤。",
        "when": "需要看某分组下有哪些客户时。",
        "when_not": "模糊找人时用 customers_search。",
        "params": _schema(
            identity_id=_IDENTITY_ID,
            node_id={"type": "integer", "minimum": 1, "optional": True},
            limit={"type": "integer", "minimum": 1, "maximum": 200, "optional": True},
        ),
        "returns": "{customers:[{id,node_id,name,phone,fields,note}]}",
    },
    {
        "name": "workbench.customers_add",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "在客户档案里新增一位客户。",
        "when": "用户口头报客户信息（如「5栋404王阿姨，养猫，性别女」）要登记时。先 customers_tree/fields 拿分组和字段，再建。",
        "when_not": "用户只是询问客户情况时不要建。",
        "params": _schema(
            identity_id=_IDENTITY_ID,
            name=_TEXT_120,
            node_id={"type": "integer", "minimum": 1, "optional": True},
            phone={"type": "string", "maxLength": 60, "optional": True},
            fields={"type": "object", "optional": True},
            note={"type": "string", "maxLength": 5000, "optional": True},
        ),
        "returns": "{ok:true,id:int}",
        "undoable": True,
    },
    {
        "name": "workbench.customers_update",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "修改客户信息（姓名/电话/字段值/备注/分组）。",
        "when": "用户要改某位客户的信息时。",
        "when_not": "只是查看时不要调用。",
        "params": _schema(
            customer_id={"type": "integer", "minimum": 1},
            name={**_TEXT_120, "optional": True},
            phone={"type": "string", "maxLength": 60, "optional": True},
            fields={"type": "object", "optional": True},
            note={"type": "string", "maxLength": 5000, "optional": True},
            node_id={"type": "integer", "minimum": 1, "optional": True},
        ),
        "returns": "{ok:true}",
        "undoable": True,
    },
    {
        "name": "workbench.customers_add_node",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "在客户分组树上新增一个节点（分组）。",
        "when": "用户要建新的分组层级（如「6栋」「4楼」）时。",
        "when_not": "不要为单个客户建分组。",
        "params": _schema(
            identity_id=_IDENTITY_ID,
            name={"type": "string", "minLength": 1, "maxLength": 60},
            parent_id={"type": "integer", "minimum": 1, "optional": True},
        ),
        "returns": "{ok:true,id:int}",
        "undoable": True,
    },
    {
        "name": "workbench.customers_add_field",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "新增一个客户自定义字段（文本或下拉选择）。",
        "when": "用户要加新的信息类别（如「性别」）时。",
        "when_not": "已有同名字段时不要重复建。",
        "params": _schema(
            identity_id=_IDENTITY_ID,
            name={"type": "string", "minLength": 1, "maxLength": 60},
            type={"type": "string", "enum": ["text", "select"], "optional": True},
            options={"type": "string", "maxLength": 500, "optional": True},
        ),
        "returns": "{ok:true,id:int}",
        "undoable": True,
    },
    {
        "name": "workbench.customers_delete",
        "tier": "T2",
        "scopes": ["workbench:write"],
        "summary": "删除一位客户档案（不可恢复）。",
        "when": "用户明确要求删除某位客户时。",
        "when_not": "任何其他情况都不要用。",
        "params": _schema(customer_id={"type": "integer", "minimum": 1}),
        "returns": "{ok:true}",
    },
    # ------------------------------------------------------------------- writes
    {
        "name": "workbench.create_task",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "在用户的工作台待办清单里新建一条任务（用户在「工作台」界面能看到的就是这张表）。",
        "when": "用户说记到待办、加到待办、提醒我、帮我建个任务、别忘了我明天要… 等任何要长期记住的待办事项时，直接调用本工具。逾期时间用 due_at（ISO 8601，例如 2026-11-07T09:00:00+08:00）。",
        "when_not": "不要用 update_session_tasks / 会话任务账本代替本工具——那只是本次对话的执行目标，不会出现在用户的工作台待办里。用户只是讨论或询问时也不要建。",
        "params": _schema(
            title=_TEXT_120,
            identity_id={**_IDENTITY_ID, "optional": True},
            due_at={"type": "string", "maxLength": 40, "optional": True},
        ),
        "returns": "{task:{id,identity_id,title,due_at,done}}",
        "undoable": True,
    },
    {
        "name": "workbench.update_task",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "修改任务标题、截止时间或完成状态。",
        "when": "用户要求改期、改名、标记完成/未完成时。",
        "when_not": "只想看任务清单时不要调用。",
        "params": _schema(
            task_id=_TASK_ID,
            title={**_TEXT_120, "optional": True},
            due_at={"type": "string", "maxLength": 40, "optional": True},
            done={"type": "boolean", "optional": True},
        ),
        "returns": "{task:{...},changed:[fields]}",
        "undoable": True,
    },
    {
        "name": "workbench.notify_user",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "在工作台发一条站内通知（会推送到已订阅设备）。",
        "when": "用户要求提醒、或长任务完成后需要主动告知时。",
        "when_not": "聊天里能直接说的话不要改成通知；同一件事不要重复发。",
        "params": _schema(
            title={"type": "string", "minLength": 1, "maxLength": 80},
            body={"type": "string", "maxLength": 300, "optional": True},
            url={"type": "string", "maxLength": 200, "optional": True},
        ),
        "returns": "{notification:{id,title,created_at}}",
        "undoable": True,
    },
    # -------------------------------------------------------------- destructive
    {
        "name": "workbench.delete_task",
        "tier": "T2",
        "scopes": ["workbench:write"],
        "summary": "删除一条任务（不可从界面恢复，只能靠回执撤销）。",
        "when": "用户明确要求删除某条任务时。",
        "when_not": "用户说‘不做了’通常应先问是标记完成还是删除。",
        "params": _schema(task_id=_TASK_ID),
        "returns": "{deleted:{...}}",
        "undoable": True,
    },
    # ---------------------------------------------------------------- hand（用户本机执行端）
    {
        "name": "hand.list_devices",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "列出用户自己电脑（Mac/Windows）上通过 EkkoHand 接入的设备与在线状态。",
        "when": "要在用户的真实电脑上截图或操作前，先确认哪台设备在线。",
        "when_not": "操作对象是容器/云电脑时不需要。",
        "params": _schema(),
        "returns": "{terminals:[{device_id,name,status,caps,idle_seconds}]}",
    },
    {
        "name": "hand.screenshot",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "截取用户自己电脑的整屏画面，存成文件并返回可直接显示的图片 markdown。",
        "when": "用户说「我的电脑」「我的屏幕」，或需要看用户本机当前画面时。",
        "when_not": "只看容器虚拟桌面时用不到。",
        "params": _schema(device={"type": "string", "maxLength": 64, "optional": True}),
        "returns": "{device,path,markdown}（把 markdown 原样贴进回复）",
    },
    {
        "name": "hand.fs_list",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "列用户自己电脑上某个目录的文件（名字/类型/大小/修改时间）。",
        "when": "要在用户本机找文件、确认路径、看桌面或下载目录时。",
        "when_not": "只想知道工作台自己的数据时不需要。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            path={"type": "string", "maxLength": 500, "optional": True},
            limit={"type": "integer", "minimum": 1, "maximum": 1000, "optional": True},
            hidden={"type": "boolean", "optional": True},
        ),
        "returns": "{device,path,total,entries:[{name,type,size,modified}],truncated}",
    },
    {
        "name": "hand.fs_read",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "读用户自己电脑上的一个文本文件（二进制返回 base64 标记）。",
        "when": "要看用户本机某个文件的内容时。",
        "when_not": "文件很大又只想找关键词时，先用 hand.script_run 跑 grep 更省。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            path={"type": "string", "minLength": 1, "maxLength": 800},
            max_bytes={"type": "integer", "minimum": 1024, "maximum": 4000000, "optional": True},
        ),
        "returns": "{device,path,binary,bytes,truncated,content|content_b64}",
    },
    {
        "name": "hand.fs_write",
        "tier": "T2",
        "scopes": ["workbench:write"],
        "summary": "在用户自己电脑上写文本文件（覆盖或追加）。",
        "when": "用户明确要求改本机某个文件、或把结果存到本机时。",
        "when_not": "只想给用户看内容时用回复正文，不要落盘。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            path={"type": "string", "minLength": 1, "maxLength": 800},
            content={"type": "string", "maxLength": 200000},
            mode={"type": "string", "enum": ["overwrite", "append"], "optional": True},
        ),
        "returns": "{device,path,mode,existed,bytes}",
    },
    {
        "name": "hand.script_run",
        "tier": "T2",
        "scopes": ["workbench:write"],
        "summary": "在用户自己电脑上跑一条 shell 命令并回传退出码与输出。",
        "when": "需要用户本机环境的能力（查系统信息、跑 CLI 工具、批量处理文件）时。",
        "when_not": "能用 hand.fs_* 完成的简单读写不要动用 shell；也不要跑需要交互输入的命令。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            script={"type": "string", "minLength": 1, "maxLength": 4000},
            cwd={"type": "string", "maxLength": 500, "optional": True},
            timeout={"type": "number", "minimum": 1, "maximum": 120, "optional": True},
            shell={"type": "string", "maxLength": 120, "optional": True},
        ),
        "returns": "{device,exit_code,cwd,duration_ms,stdout,stderr}",
    },
    {
        "name": "hand.input_click",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "在用户自己电脑的屏幕坐标处点一下鼠标左键。",
        "when": "配合 hand.screenshot 看清界面后，点某个按钮/输入框。",
        "when_not": "不知道坐标时先截图；不要盲点。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            x={"type": "integer", "minimum": 0, "maximum": 20000},
            y={"type": "integer", "minimum": 0, "maximum": 20000},
        ),
        "returns": "{device,x,y,backend}",
    },
    {
        "name": "hand.input_type",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "把一段文本输入到用户电脑当前焦点处。",
        "when": "已点击输入框，需要填内容时。",
        "when_not": "密码/验证码类不要代填，交给用户自己来。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            text={"type": "string", "minLength": 1, "maxLength": 4000},
        ),
        "returns": "{device,typed,backend}",
    },
    {
        "name": "hand.input_key",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "按一个键或组合键（如 return、cmd+space、shift+tab）。",
        "when": "提交表单、切换应用、快捷键操作时。",
        "when_not": "能直接点按钮就不要用快捷键。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            keys={"type": "string", "minLength": 1, "maxLength": 80},
        ),
        "returns": "{device,keys,backend}",
    },
    {
        "name": "hand.input_drag",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "在用户电脑上按住鼠标从一点拖到另一点。",
        "when": "拖文件、拖选文本、拖动滑块或窗口时。",
        "when_not": "只是点击用 hand.input_click；先截图确认起点终点。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            x1={"type": "integer", "minimum": 0, "maximum": 20000},
            y1={"type": "integer", "minimum": 0, "maximum": 20000},
            x2={"type": "integer", "minimum": 0, "maximum": 20000},
            y2={"type": "integer", "minimum": 0, "maximum": 20000},
            steps={"type": "integer", "minimum": 2, "maximum": 60, "optional": True},
        ),
        "returns": "{device,x1,y1,x2,y2,steps,backend}",
    },
    {
        "name": "hand.input_scroll",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "在用户电脑上滚动页面（正数向下、负数向上，单位是行）。",
        "when": "页面没显示全、要往下翻时。",
        "when_not": "一次滚太多容易越过目标，先小幅度滚再截图确认。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            amount={"type": "integer", "minimum": -100, "maximum": 100},
        ),
        "returns": "{device,amount,unit,backend}",
    },
    {
        "name": "hand.window_list",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "列用户电脑上打开的窗口（标题、进程、pid、矩形、是否前台）。仅 Windows 支持。",
        "when": "要操作某个窗口但不确定它在不在、标题叫什么、pid 是多少时；它是 ui.tree / ui.find 的第一步。",
        "when_not": "只想看屏幕内容用 hand.screenshot，不要为了看一眼去列窗口。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            query={"type": "string", "maxLength": 80, "optional": True},
        ),
        "returns": "{device,total,windows:[{handle,title,class,pid,process,rect,minimized,foreground}]}",
    },
    {
        "name": "hand.ui_tree",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "导出某个窗口的控件树：名字、控件类型、AutomationId、矩形、支持的操作模式。仅 Windows。",
        "when": "按坐标点不中、或想稳定找到某个按钮/输入框时；先看树，再用 ui.find / ui.invoke。",
        "when_not": "窗口整块没有子控件（树只有一层）时，用截图 + input.click 更省事。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            pid={"type": "integer", "minimum": 1, "optional": True},
            title={"type": "string", "maxLength": 200, "optional": True},
            depth={"type": "integer", "minimum": 1, "maximum": 8, "optional": True},
            max_nodes={"type": "integer", "minimum": 20, "maximum": 3000, "optional": True},
        ),
        "returns": "{device,window:{name,pid},nodes,tree}",
    },
    {
        "name": "hand.ui_find",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "在窗口里按控件名字或 AutomationId 查找，回候选（含矩形与中心点坐标）。仅 Windows。",
        "when": "知道按钮名（「保存」「确定」）或从 ui.tree 拿到 AutomationId 时；拿到的中心点可直接给 hand.input_click。",
        "when_not": "查不到就回 ui.tree 看真实名字，不要硬猜同义词反复试。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            pid={"type": "integer", "minimum": 1, "optional": True},
            title={"type": "string", "maxLength": 200, "optional": True},
            name={"type": "string", "maxLength": 200, "optional": True},
            automation_id={"type": "string", "maxLength": 200, "optional": True},
            control_type={"type": "string", "maxLength": 60, "optional": True},
            limit={"type": "integer", "minimum": 1, "maximum": 200, "optional": True},
        ),
        "returns": "{device,window,count,matches:[{name,control_type,automation_id,rect,cx,cy,patterns}]}",
    },
    {
        "name": "hand.ui_invoke",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "对控件直接触发操作（invoke 点击 / set_value 填入 / toggle / select / expand / collapse / focus），不依赖坐标。仅 Windows。",
        "when": "ui.find 找到控件且它支持对应模式时——比坐标点击稳，不受 DPI 缩放和窗口移动影响。",
        "when_not": "控件 patterns 里没有可用模式时，回退 hand.input_click 点中心点。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            pid={"type": "integer", "minimum": 1, "optional": True},
            title={"type": "string", "maxLength": 200, "optional": True},
            name={"type": "string", "maxLength": 200, "optional": True},
            automation_id={"type": "string", "maxLength": 200, "optional": True},
            action={"type": "string",
                    "enum": ["invoke", "toggle", "select", "expand", "collapse", "set_value", "focus"],
                    "optional": True},
            value={"type": "string", "maxLength": 4000, "optional": True},
        ),
        "returns": "{device,action,target}",
    },
    {
        "name": "hand.app_list",
        "tier": "T0",
        "scopes": ["workbench:read"],
        "summary": "列用户电脑上已安装的 App（名字与路径），可按名字过滤。",
        "when": "要打开某个程序但不确定名字怎么写时。",
        "when_not": "已知 App 名字就直接 hand.app_launch，不要先列一遍。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            query={"type": "string", "maxLength": 80, "optional": True},
            limit={"type": "integer", "minimum": 1, "maximum": 500, "optional": True},
        ),
        "returns": "{device,total,truncated,apps:[{name,path,folder}]}",
    },
    {
        "name": "hand.app_launch",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "打开用户电脑上的一个 App；已在运行时等于切到前台。",
        "when": "要用某个程序完成后续操作时。",
        "when_not": "需要聚焦的窗口已经在前台时不要重复调。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            name={"type": "string", "maxLength": 120, "optional": True},
            path={"type": "string", "maxLength": 500, "optional": True},
        ),
        "returns": "{device,launched,backend}",
    },
    {
        "name": "hand.fs_move",
        "tier": "T1",
        "scopes": ["workbench:write"],
        "summary": "在用户电脑上移动或重命名文件/目录。",
        "when": "整理文件、把结果挪到桌面或归档目录时。",
        "when_not": "跨设备（比如和云电脑之间）不能用它，只能本机内部移动。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            **{"from": {"type": "string", "minLength": 1, "maxLength": 800}},
            to={"type": "string", "minLength": 1, "maxLength": 800},
            overwrite={"type": "boolean", "optional": True},
        ),
        "returns": "{device,from,to,overwritten}",
    },
    {
        "name": "hand.fs_delete",
        "tier": "T2",
        "scopes": ["workbench:write"],
        "summary": "删除用户电脑上的文件或目录（不可恢复）。",
        "when": "用户明确要求删掉某个文件/目录时。",
        "when_not": "只是想清理临时文件时先问；不确定路径不要猜。",
        "params": _schema(
            device={"type": "string", "maxLength": 64, "optional": True},
            path={"type": "string", "minLength": 1, "maxLength": 800},
            recursive={"type": "boolean", "optional": True},
        ),
        "returns": "{device,path,kind,removed,bytes}",
    },
]

_BY_NAME = {item["name"]: item for item in CAPABILITIES}


def manifest_payload() -> dict:
    digest = hashlib.sha256(
        json.dumps(CAPABILITIES, ensure_ascii=False, sort_keys=True).encode("utf-8")
    ).hexdigest()[:16]
    return {
        "version": MANIFEST_VERSION,
        "hash": digest,
        "tiers": {
            "T0": "read-only",
            "T1": "reversible write (undo recorded)",
            "T2": "destructive, requires dry_run receipt",
        },
        "capabilities": [
            {
                "name": item["name"],
                "tier": item["tier"],
                "summary": item["summary"],
                "when": item["when"],
                "when_not": item["when_not"],
                "params": item["params"],
                "undoable": bool(item.get("undoable")),
            }
            for item in CAPABILITIES
        ],
    }


def get(name: str) -> dict | None:
    return _BY_NAME.get(name)


def search(query: str) -> list[dict]:
    needle = query.strip().lower()
    if not needle:
        # No filter means "show me the outline": agents call this first to see
        # what exists. Returning nothing here only taught them to give up.
        return [
            {"name": item["name"], "tier": item["tier"], "summary": item["summary"], "params": item["params"]}
            for item in CAPABILITIES
        ]
    scored: list[tuple[int, dict]] = []
    for item in CAPABILITIES:
        haystack = " ".join(
            [item["name"], item["summary"], item.get("when", ""), item.get("when_not", "")]
        ).lower()
        score = 0
        if needle in item["name"].lower():
            score += 5
        if needle in item["summary"].lower():
            score += 3
        if needle in haystack:
            score += 1
        if score:
            scored.append((score, item))
    scored.sort(key=lambda pair: -pair[0])
    return [
        {"name": item["name"], "tier": item["tier"], "summary": item["summary"], "params": item["params"]}
        for _, item in scored[:8]
    ]