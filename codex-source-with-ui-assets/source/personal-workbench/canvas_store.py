"""Versioned, account-workspace scoped canvas persistence and validation.

A v3 canvas is the single source of truth for module instances: which modules
exist on a page, how they are configured, and where they sit.  Module business
data (habit logs, etc.) is keyed by (identity_id, instance_id) so removing a
card never destroys the data behind it.
"""
import copy
import json
import re
import urllib.parse
from pathlib import Path

WIDGETS_DIR = Path(__file__).resolve().parent / 'widgets'
MODULES_DIR = Path(__file__).resolve().parent / 'modules'

SETTING_TYPES = {
    'text', 'textarea', 'number', 'range', 'select', 'multiselect',
    'checkbox', 'color', 'time', 'date', 'schedule', 'order', 'list',
}


def _clean_schema_item(raw):
    if not isinstance(raw, dict):
        return None
    key = raw.get('key')
    kind = raw.get('type')
    if not isinstance(key, str) or not key or len(key) > 40 or kind not in SETTING_TYPES:
        return None
    item = {
        'key': key,
        'type': kind,
        'label': str(raw.get('label', key))[:80],
    }
    if 'default' in raw:
        item['default'] = raw['default']
    if isinstance(raw.get('options'), list):
        item['options'] = [str(value)[:80] for value in raw['options'][:40] if str(value).strip()]
    for field in ('min', 'max'):
        if isinstance(raw.get(field), (int, float)) and not isinstance(raw.get(field), bool):
            item[field] = raw[field]
    if isinstance(raw.get('maxlength'), int) and 0 < raw['maxlength'] <= 2000:
        item['maxlength'] = raw['maxlength']
    if raw.get('required') is True:
        item['required'] = True
    return item


def _clean_schema(value):
    if not isinstance(value, list):
        return []
    return [item for item in (_clean_schema_item(raw) for raw in value[:40]) if item]


def _defaults_for(schema):
    defaults = {}
    for item in schema:
        if 'default' in item:
            defaults[item['key']] = copy.deepcopy(item['default'])
    return defaults


def _clean_schedule(value, default=None):
    if not isinstance(value, dict):
        return copy.deepcopy(default) if default is not None else {'kind': 'daily', 'days': [1, 2, 3, 4, 5, 6, 7]}
    kind = value.get('kind')
    if kind not in ('daily', 'weekly'):
        kind = 'daily'
    raw_days = value.get('days')
    days = []
    if isinstance(raw_days, list):
        for day in raw_days[:7]:
            if type(day) is int and 1 <= day <= 7 and day not in days:
                days.append(day)
    if not days:
        days = [1, 2, 3, 4, 5, 6, 7] if kind == 'daily' else [1]
    return {'kind': kind, 'days': sorted(days)}


def _clean_setting_value(item, value):
    kind = item['type']
    options = item.get('options') or []
    if kind in ('text', 'textarea', 'time', 'date'):
        if not isinstance(value, str):
            raise ValueError(f'{item["key"]} 必须是文本。')
        limit = item.get('maxlength') or (200 if kind == 'text' else 2000)
        return value.strip()[:limit]
    if kind == 'color':
        if not isinstance(value, str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', value):
            raise ValueError(f'{item["key"]} 颜色无效。')
        return value.lower()
    if kind in ('number', 'range'):
        if type(value) not in (int, float) or isinstance(value, bool):
            raise ValueError(f'{item["key"]} 必须是数字。')
        low = item.get('min', 0)
        high = item.get('max', 1_000_000)
        return max(low, min(high, value))
    if kind == 'select':
        if value not in options:
            raise ValueError(f'{item["key"]} 取值无效。')
        return value
    if kind == 'multiselect':
        if not isinstance(value, list):
            raise ValueError(f'{item["key"]} 必须是列表。')
        result = []
        for entry in value[:40]:
            if entry in options and entry not in result:
                result.append(entry)
        return result
    if kind == 'checkbox':
        if type(value) is not bool:
            raise ValueError(f'{item["key"]} 必须是布尔值。')
        return value
    if kind == 'schedule':
        return _clean_schedule(value, item.get('default'))
    if kind == 'order':
        if not isinstance(value, list):
            raise ValueError(f'{item["key"]} 必须是列表。')
        result = []
        for entry in value[:40]:
            if entry in options and entry not in result:
                result.append(entry)
        # Keep every known block once; newly added blocks land at the end.
        for entry in options:
            if entry not in result:
                result.append(entry)
        return result
    if kind == 'list':
        if not isinstance(value, list):
            raise ValueError(f'{item["key"]} 必须是列表。')
        return [str(entry)[:200] for entry in value[:30] if str(entry).strip()]
    return None


def normalize_settings(value, schema):
    """Validate module-specific settings against the manifest schema.

    Unknown keys are dropped rather than rejected so an older client cannot be
    bricked by a manifest gaining a field.  Missing keys keep their defaults.
    """
    if value is None:
        value = {}
    if not isinstance(value, dict):
        raise ValueError('模块设置无效。')
    result = {}
    for item in schema:
        key = item['key']
        if key in value:
            result[key] = _clean_setting_value(item, value[key])
        elif 'default' in item:
            result[key] = copy.deepcopy(item['default'])
    return result


def registered_widgets(surface, role):
    """Trusted local widget manifests; browser never accepts arbitrary script URLs."""
    result = []
    for path in sorted(WIDGETS_DIR.glob('*/manifest.json')):
        try:
            spec = json.loads(path.read_text())
            key = spec['key']
            entry = spec['entry']
            if key != path.parent.name or not key.replace('-', '').isalnum():
                continue
            if Path(entry).name != entry or not entry.endswith('.js') or not (path.parent / entry).is_file():
                continue
            if surface not in spec.get('surfaces', []) or (spec.get('admin_only') and role != 'admin'):
                continue
            w = spec.get('width', 6)
            h = spec.get('height', 6)
            if type(w) is not int or type(h) is not int or not (1 <= w <= 12 and 3 <= h <= 40):
                continue
            result.append({'type_id': f'{surface}.{key}', 'key': key, 'name': str(spec['name'])[:80],
                           'width': w, 'height': h, 'multiple': bool(spec.get('multiple')),
                           'entry': f'/widgets/{key}/{entry}'})
        except (ValueError, KeyError, TypeError, OSError):
            continue
    return result


def registered_cards(surface, role):
    """Card modules installed under modules/<id>/ with kind=card."""
    result = []
    if not MODULES_DIR.is_dir():
        return result
    for manifest_path in sorted(MODULES_DIR.glob('*/manifest.json')):
        try:
            spec = json.loads(manifest_path.read_text(encoding='utf-8'))
            module_id = str(spec.get('id', ''))
            if module_id != manifest_path.parent.name or not module_id.replace('-', '').isalnum():
                continue
            if spec.get('kind') != 'card':
                continue
            entry = str(spec.get('entry', ''))
            if not entry.endswith('.js') or Path(entry).name != entry or not (manifest_path.parent / entry).is_file():
                continue
            surfaces = spec.get('surface', ['identity'])
            if isinstance(surfaces, str):
                surfaces = [surfaces]
            if not isinstance(surfaces, list) or surface not in surfaces:
                continue
            if spec.get('admin_only') and role != 'admin':
                continue
            size = spec.get('default_size') or {}
            w = size.get('w', 6)
            h = size.get('h', 12)
            if type(w) is not int or type(h) is not int or not (1 <= w <= 12 and 3 <= h <= 40):
                w, h = 6, 12
            schema = _clean_schema(spec.get('settings'))
            result.append({
                'type_id': f'{surface}.{module_id}',
                'key': module_id,
                'name': str(spec.get('name', module_id))[:80],
                'description': str(spec.get('description', ''))[:240],
                'width': w,
                'height': h,
                'multiple': bool(spec.get('multiple')),
                # 带上 manifest 版本：模块内容变了 URL 就变，浏览器缓存可靠失效
                'entry': f'/modules/{module_id}/{entry}?v={urllib.parse.quote(str(spec.get("version", "0.0.0"))[:40], safe="")}',
                'style': f'/modules/{module_id}/{spec["style"]}?v={urllib.parse.quote(str(spec.get("version", "0.0.0"))[:40], safe="")}' if spec.get('style') else '',
                'settings': schema,
                'settings_defaults': _defaults_for(schema),
                'views': spec.get('views') if isinstance(spec.get('views'), list) else [],
                'legacy': False,
            })
        except (ValueError, KeyError, TypeError, OSError, json.JSONDecodeError):
            continue
    return result


# Legacy host-rendered tiles kept only so old saved layouts still validate.
# The new identity page never shows these in its picker.
DEFINITIONS = {
    # overview 的 tasks/plans 已由同名卡片模块接管（总览全模块化）；openlist/ai-search
    # 是无入口的遗留内置，仅保留以保证旧存档能校验，不会出现在添加列表里。
    'overview': [('openlist', '网盘管理', 12, 3), ('ai-search', '总览 AI', 12, 7)],
    'identity': [('summary', '身份概况', 12, 5), ('plan', '身份计划', 4, 12)],
    'worker': [('summary', '身份概况', 12, 5), ('tasks', '待办事项', 8, 14), ('plan', '身份计划', 4, 12)],
    'learner': [('progress', '学习进度', 6, 5), ('arrangements', '学习安排', 6, 8), ('shortcuts', '快捷访问', 6, 7), ('materials', '课程资料', 6, 10)],
    'toolbox': [('collaboration', '设备协作', 12, 7)],
    'tool-device': [('devices', '设备与接收者', 6, 12), ('send', '发送内容', 6, 12), ('history', '收件箱与发送记录', 12, 12)],
}


def surface_for(db, canvas_id):
    if canvas_id in ('overview', 'toolbox', 'tool-device'):
        return canvas_id
    if canvas_id.startswith('identity-template:'):
        surface = canvas_id.split(':', 1)[1]
        if surface == 'generic':
            surface = 'identity'
        if surface in ('identity', 'worker', 'learner'):
            return surface
    if canvas_id.startswith('identity:'):
        try:
            uid = int(canvas_id.split(':', 1)[1])
        except ValueError:
            raise ValueError('无效的身份画布。')
        row = db.execute('SELECT module_id FROM identities WHERE id=?', (uid,)).fetchone()
        if not row:
            raise ValueError('身份不存在。')
        # Every identity now renders the modular identity canvas.  module_id is
        # kept only for legacy learner API guards and data migration.
        return 'identity'
    raise ValueError('画布不存在。')


def catalog(surface, role):
    builtins = [dict(type_id=f'{surface}.{key}', key=key, name=name, width=w, height=h,
                     multiple=False, settings=[], legacy=True)
                for key, name, w, h in DEFINITIONS.get(surface, []) if not (key == 'openlist' and role != 'admin')]
    keys = {item['key'] for item in builtins}
    cards = [item for item in registered_cards(surface, role) if item['key'] not in keys]
    widgets = [item for item in registered_widgets(surface, role) if item['key'] not in keys | {c['key'] for c in cards}]
    return builtins + cards + widgets


def intersects(a, b):
    return a['x'] < b['x'] + b['w'] and b['x'] < a['x'] + a['w'] and a['y'] < b['y'] + b['h'] and b['y'] < a['y'] + a['h']


def _migrate_identity_instances(value):
    """Map pre-modular tiles onto card module ids without touching anything else."""
    if not isinstance(value, dict):
        return value
    items = value.get('instances')
    if not isinstance(items, list):
        return value
    mapping = {'summary': 'progress', 'plan': 'progress', 'tasks': 'tasks'}
    for item in items:
        if not isinstance(item, dict):
            continue
        tid = item.get('type_id')
        if not isinstance(tid, str):
            continue
        prefix, _, key = tid.partition('.')
        if prefix in ('identity', 'worker') and key in mapping:
            item['type_id'] = f'identity.{mapping[key]}'
        elif prefix == 'worker' and key == 'progress':
            item['type_id'] = 'identity.progress'
        elif prefix == 'learner':
            learner_mapping = {
                'progress': 'progress',
                'arrangements': 'tasks',
                'shortcuts': 'shortcuts',
                'materials': 'materials',
            }
            if key in learner_mapping:
                item['type_id'] = f'identity.{learner_mapping[key]}'
    return value


def validate(value, canvas_id, surface, role, strict=True):
    if not isinstance(value, dict) or value.get('version') != 3 or isinstance(value.get('version'), bool):
        raise ValueError('需要 v3 画布。')
    canvas = value.get('canvas', {})
    if not isinstance(canvas, dict) or canvas.get('id') != canvas_id or type(canvas.get('allow_overlap')) is not bool:
        raise ValueError('无效的画布设置。')
    items = value.get('instances')
    if not isinstance(items, list) or len(items) > 64:
        raise ValueError('模块列表无效。')
    definitions = {item['type_id']: item for item in catalog(surface, role)}
    ids = set()
    types = {}
    normalized = []
    for item in items:
        if not isinstance(item, dict):
            raise ValueError('模块无效。')
        iid = item.get('instance_id')
        tid = item.get('type_id')
        if not isinstance(iid, str) or not iid or len(iid) > 80 or not iid.replace('_', '').replace('-', '').isalnum() or iid in ids:
            raise ValueError('模块实例标识无效或重复。')
        definition = definitions.get(tid)
        if definition is None or (tid in types and not definition.get('multiple')):
            # Stored layouts may reference widgets removed from the catalog;
            # drop them on read, reject them on write.
            if strict:
                raise ValueError('模块不可用、无权访问或不允许重复。')
            continue
        config = item.get('config', {})
        if not isinstance(config, dict) or len(config) > 40 or len(json.dumps(config, ensure_ascii=False)) > 16384:
            raise ValueError('模块配置无效。')
        normalized_config = {}
        if 'label' in config:
            if not isinstance(config['label'], str) or len(config['label']) > 80:
                raise ValueError('模块名称无效。')
            normalized_config['label'] = config['label'].strip()
        if 'variant' in config:
            if config['variant'] not in ('solid', 'soft', 'glass', 'outline'):
                raise ValueError('模块外壳无效。')
            normalized_config['variant'] = config['variant']
        for color_key in ('accent', 'background', 'backgroundNight'):
            if color_key in config:
                if not isinstance(config[color_key], str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', config[color_key]):
                    raise ValueError('模块颜色无效。')
                normalized_config[color_key] = config[color_key].lower()
        if 'radius' in config:
            if type(config['radius']) is not int or not 0 <= config['radius'] <= 40:
                raise ValueError('模块圆角无效。')
            normalized_config['radius'] = config['radius']
        if 'opacity' in config:
            if type(config['opacity']) not in (int, float) or not .55 <= config['opacity'] <= 1:
                raise ValueError('模块透明度无效。')
            normalized_config['opacity'] = float(config['opacity'])
        for flag in ('locked', 'lockedSize', 'hiddenDesktop', 'hiddenMobile'):
            if flag in config:
                if type(config[flag]) is not bool:
                    raise ValueError('模块显示设置无效。')
                normalized_config[flag] = config[flag]
        if 'settings' in config:
            schema = definition.get('settings') or []
            # 没有设置项的模块带个空 settings 是允许的（比如客户档案），只有真带了内容又没 schema 才拒绝
            if not schema and config['settings']:
                raise ValueError('该模块没有可配置项。')
            normalized_config['settings'] = normalize_settings(config['settings'], schema)
        result = {'instance_id': iid, 'type_id': tid, 'config': normalized_config}
        for profile in ('desktop', 'mobile'):
            geo = item.get(profile)
            if not isinstance(geo, dict) or set(geo) != {'x', 'y', 'w', 'h', 'z'} or any(type(v) is not int for v in geo.values()):
                raise ValueError('模块位置和尺寸必须是整数。')
            if not (1 <= geo['w'] <= 12 and 3 <= geo['h'] <= 40 and 1 <= geo['x'] <= 13 - geo['w'] and 1 <= geo['y'] <= 150 and geo['y'] + geo['h'] <= 181 and 0 <= geo['z'] <= 1000):
                raise ValueError('模块超出画布边界。')
            if not canvas['allow_overlap'] and any(intersects(geo, other[profile]) for other in normalized):
                raise ValueError('请先关闭模块重叠，或开启允许重叠。')
            result[profile] = dict(geo)
        ids.add(iid)
        types[tid] = types.get(tid, 0) + 1
        normalized.append(result)
    return {'version': 3, 'canvas': {'id': canvas_id, 'allow_overlap': canvas['allow_overlap']}, 'instances': normalized}


def learner_default_layout(canvas_id, role, goal=0):
    """First-run layout for a legacy learner identity.

    The four blocks that used to live on the fixed learner page become normal,
    removable card instances.  module_id stays 'learner' so the existing
    OpenList/material APIs keep their guards, while the page itself is the same
    canvas used by every other identity.
    """
    by_key = {item['key']: item for item in registered_cards('identity', role)}
    specs = (
        ('tasks', 1, 1, 7, 12),
        ('progress', 8, 1, 5, 8),
        ('shortcuts', 8, 9, 5, 8),
        ('materials', 1, 13, 7, 12),
    )
    instances = []
    mobile_y = 1
    for key, x, y, w, h in specs:
        definition = by_key.get(key)
        if not definition:
            continue
        settings = copy.deepcopy(definition.get('settings_defaults') or {})
        if goal and key in ('tasks', 'progress'):
            settings['weeklyGoal'] = max(1, min(50, int(goal)))
        instances.append({
            'instance_id': f'w_learner_{key}',
            'type_id': definition['type_id'],
            'config': {'settings': settings},
            'desktop': {'x': x, 'y': y, 'w': w, 'h': h, 'z': 0},
            'mobile': {'x': 1, 'y': mobile_y, 'w': 12, 'h': h, 'z': 0},
        })
        mobile_y += h
    return {'version': 3, 'canvas': {'id': canvas_id, 'allow_overlap': False}, 'instances': instances}


def default_for_canvas(db, canvas_id, surface, role):
    """Return the correct first-run/reset layout for a canvas.

    Legacy learner identities keep their four learning blocks on reset; new
    identities and non-learner surfaces start with the single tasks card.
    """
    if canvas_id.startswith('identity:'):
        try:
            uid = int(canvas_id.split(':', 1)[1])
            row = db.execute('SELECT module_id, weekly_goal FROM identities WHERE id=?', (uid,)).fetchone()
            if row and row[0] == 'learner':
                return learner_default_layout(canvas_id, role, int(row[1] or 0))
        except (ValueError, TypeError, IndexError):
            pass
    return default_layout(canvas_id, surface, role)


def default_layout(canvas_id, surface, role):
    """A brand-new identity starts with one removable tasks card, not a template."""
    if canvas_id == 'overview':
        # Overview is fully modular: the dashboard is just the tasks+plans
        # modules placed on the canvas; users can move/remove/add freely.
        cards = {item['key']: item for item in registered_cards('overview', role)}
        instances = []
        if 'tasks' in cards:
            instances.append({'instance_id': 'w_ov_tasks', 'type_id': 'overview.tasks',
                              'config': {'settings': copy.deepcopy(cards['tasks'].get('settings_defaults') or {})},
                              'desktop': {'x': 1, 'y': 1, 'w': 7, 'h': 12, 'z': 1},
                              'mobile': {'x': 1, 'y': 1, 'w': 12, 'h': 12, 'z': 1}})
        if 'plans' in cards:
            instances.append({'instance_id': 'w_ov_plans', 'type_id': 'overview.plans',
                              'config': {'settings': copy.deepcopy(cards['plans'].get('settings_defaults') or {})},
                              'desktop': {'x': 8, 'y': 1, 'w': 5, 'h': 12, 'z': 2},
                              'mobile': {'x': 1, 'y': 13, 'w': 12, 'h': 12, 'z': 2}})
        return {'version': 3, 'canvas': {'id': canvas_id, 'allow_overlap': False}, 'instances': instances}
    if canvas_id.startswith('identity:'):
        cards = registered_cards('identity', role)
        definition = next((item for item in cards if item['key'] == 'tasks'), cards[0] if cards else None)
        if definition:
            return {'version': 3, 'canvas': {'id': canvas_id, 'allow_overlap': False}, 'instances': [{
                'instance_id': 'w_tasks',
                'type_id': definition['type_id'],
                'config': {'settings': copy.deepcopy(definition.get('settings_defaults') or {})},
                'desktop': {'x': 1, 'y': 1, 'w': 12, 'h': 10, 'z': 0},
                'mobile': {'x': 1, 'y': 1, 'w': 12, 'h': 10, 'z': 0},
            }]}
    items = []
    y = 1
    for index, definition in enumerate(catalog(surface, role)):
        if definition.get('entry'):
            continue
        h = definition['height']
        w = definition['width']
        desktop = None
        for row in range(1, 151):
            for column in range(1, 14 - w):
                candidate = {'x': column, 'y': row, 'w': w, 'h': h, 'z': index}
                if all(not intersects(candidate, item['desktop']) for item in items):
                    desktop = candidate
                    break
            if desktop:
                break
        items.append({'instance_id': f"w_{definition['key']}", 'type_id': definition['type_id'], 'config': {},
                      'desktop': desktop,
                      'mobile': {'x': 1, 'y': y, 'w': 12, 'h': h, 'z': index}})
        y += h
    return {'version': 3, 'canvas': {'id': canvas_id, 'allow_overlap': False}, 'instances': items}


def _read(db, key):
    row = db.execute('SELECT value FROM app_settings WHERE key=?', (key,)).fetchone()
    return json.loads(row[0]) if row else None


def load(db, canvas_id, role):
    surface = surface_for(db, canvas_id)
    saved = _read(db, 'canvas:' + canvas_id)
    if saved is not None:
        if canvas_id.startswith('identity:'):
            saved = _migrate_identity_instances(saved)
            try:
                uid = int(canvas_id.split(':', 1)[1])
                row = db.execute('SELECT weekly_goal FROM identities WHERE id=?', (uid,)).fetchone()
                goal = int(row[0]) if row and row[0] else 0
                if goal and isinstance(saved.get('instances'), list):
                    for item in saved['instances']:
                        if item.get('type_id') == 'identity.progress':
                            config = item.get('config')
                            if not isinstance(config, dict):
                                config = {}
                                item['config'] = config
                            settings = config.get('settings')
                            if not isinstance(settings, dict):
                                settings = {}
                                config['settings'] = settings
                            settings.setdefault('weeklyGoal', max(1, min(50, goal)))
            except (ValueError, TypeError, IndexError):
                pass
        return validate(saved, canvas_id, surface, role, strict=False), False
    if canvas_id.startswith('identity:'):
        # Identity no longer follows a shared base template.  A missing canvas
        # means "new identity": one removable tasks card.  Legacy learner
        # identities instead receive their four learning blocks once, then the
        # result is saved like any other canvas.
        return default_for_canvas(db, canvas_id, surface, role), False
    result = default_layout(canvas_id, surface, role)
    legacy = _read(db, 'learner_layout' if surface == 'learner' else 'module_layout:' + surface)
    if legacy:
        desktop = legacy.get('desktop', legacy).get('widgets', {})
        mobile = legacy.get('mobile', {}).get('widgets', {})
        shift = 3 if surface == 'overview' and 'openlist' not in desktop and role == 'admin' else 0
        for item in result['instances']:
            key = item['type_id'].split('.', 1)[1]
            if key in desktop:
                item['desktop'] = {**desktop[key], 'y': desktop[key]['y'] + shift, 'z': item['desktop']['z']}
        bottom = max((g['y'] + g['h'] + shift for g in desktop.values()), default=1)
        for item in result['instances']:
            key = item['type_id'].split('.', 1)[1]
            if key not in desktop and key != 'openlist':
                item['desktop']['y'] = bottom
                bottom += item['desktop']['h']
        order = {k: v.get('order', 999) for k, v in mobile.items()}
        ordered = sorted(result['instances'], key=lambda i: order.get(i['type_id'].split('.', 1)[1], 0 if i['type_id'].endswith('.openlist') else 1000))
        y = 1
        for item in ordered:
            key = item['type_id'].split('.', 1)[1]
            height = mobile.get(key, {}).get('height')
            if height:
                item['mobile']['h'] = max(3, min(40, round(height / 44)))
            item['mobile']['y'] = y
            y += item['mobile']['h']
        result = validate(result, canvas_id, surface, role)
    return result, False


def instances(db, identity_id):
    """Return the current identity canvas instances, or an empty list."""
    layout, _ = load(db, f'identity:{int(identity_id)}', 'member')
    return layout.get('instances', [])


def find_instance(db, identity_id, instance_id):
    for item in instances(db, identity_id):
        if item.get('instance_id') == instance_id:
            return item
    return None


def save(db, canvas_id, value, role):
    surface = surface_for(db, canvas_id)
    result = validate(value, canvas_id, surface, role)
    db.execute('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
               ('canvas:' + canvas_id, json.dumps(result, separators=(',', ':'))))
    return result