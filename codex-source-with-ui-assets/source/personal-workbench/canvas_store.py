"""Versioned, account-workspace scoped canvas persistence and validation."""
import copy
import json
from pathlib import Path

WIDGETS_DIR = Path(__file__).resolve().parent / 'widgets'


def registered_widgets(surface, role):
    """Trusted local manifests; browser never accepts arbitrary script URLs."""
    result=[]
    for path in sorted(WIDGETS_DIR.glob('*/manifest.json')):
        try:
            spec=json.loads(path.read_text())
            key=spec['key']; entry=spec['entry']
            if key != path.parent.name or not key.replace('-','').isalnum(): continue
            if Path(entry).name != entry or not entry.endswith('.js') or not (path.parent/entry).is_file(): continue
            if surface not in spec.get('surfaces',[]) or (spec.get('admin_only') and role!='admin'): continue
            w=spec.get('width',6); h=spec.get('height',6)
            if type(w) is not int or type(h) is not int or not (1<=w<=12 and 3<=h<=40): continue
            result.append({'type_id':f'{surface}.{key}','key':key,'name':str(spec['name'])[:80],'width':w,'height':h,'multiple':False,'entry':f'/widgets/{key}/{entry}'})
        except (ValueError,KeyError,TypeError,OSError): continue
    return result

DEFINITIONS = {
    'overview': [('openlist','网盘管理',12,3),('ai-search','总览 AI',12,7),('tasks','待处理事项',7,11),('plans','身份计划',5,11)],
    'identity': [('summary','身份概况',12,5),('tasks','待办事项',8,14),('plan','身份计划',4,12)],
    'worker': [('summary','身份概况',12,5),('tasks','待办事项',8,14),('plan','身份计划',4,12)],
    'learner': [('progress','学习进度',6,5),('arrangements','学习安排',6,8),('shortcuts','快捷访问',6,7),('materials','课程资料',6,10)],
    'toolbox': [('collaboration','设备协作',12,7)],
    'tool-device': [('devices','设备与接收者',6,12),('send','发送内容',6,12),('history','收件箱与发送记录',12,12)],
}


def surface_for(db, canvas_id):
    if canvas_id in ('overview','toolbox','tool-device'):
        return canvas_id
    if canvas_id.startswith('identity-template:'):
        surface = canvas_id.split(':',1)[1]
        if surface == 'generic': surface = 'identity'
        if surface in ('identity','worker','learner'): return surface
    if canvas_id.startswith('identity:'):
        try: uid = int(canvas_id.split(':',1)[1])
        except ValueError: raise ValueError('无效的身份画布。')
        row = db.execute('SELECT module_id FROM identities WHERE id=?',(uid,)).fetchone()
        if row: return row[0] if row[0] in ('worker','learner') else 'identity'
    raise ValueError('画布不存在。')


def catalog(surface, role):
    builtins = [dict(type_id=f'{surface}.{key}', key=key, name=name, width=w, height=h, multiple=False)
            for key,name,w,h in DEFINITIONS[surface] if not (key=='openlist' and role!='admin')]
    keys={item['key'] for item in builtins}
    return builtins+[item for item in registered_widgets(surface,role) if item['key'] not in keys]


def intersects(a,b):
    return a['x']<b['x']+b['w'] and b['x']<a['x']+a['w'] and a['y']<b['y']+b['h'] and b['y']<a['y']+a['h']


def validate(value, canvas_id, surface, role, strict=True):
    if not isinstance(value,dict) or value.get('version') != 3 or isinstance(value.get('version'),bool):
        raise ValueError('需要 v3 画布。')
    canvas=value.get('canvas',{})
    if not isinstance(canvas,dict) or canvas.get('id')!=canvas_id or type(canvas.get('allow_overlap')) is not bool:
        raise ValueError('无效的画布设置。')
    items=value.get('instances')
    if not isinstance(items,list) or len(items)>64: raise ValueError('模块列表无效。')
    allowed={item['type_id'] for item in catalog(surface,role)}
    ids=set(); types=set(); normalized=[]
    for item in items:
        if not isinstance(item,dict): raise ValueError('模块无效。')
        iid=item.get('instance_id'); tid=item.get('type_id')
        if not isinstance(iid,str) or not iid or len(iid)>80 or not iid.replace('_','').replace('-','').isalnum() or iid in ids:
            raise ValueError('模块实例标识无效或重复。')
        if tid not in allowed or tid in types:
            # Stored layouts may reference widgets that were removed from the
            # catalog later; drop them on read, reject them on write.
            if strict: raise ValueError('模块不可用、无权访问或不允许重复。')
            continue
        config=item.get('config',{})
        if not isinstance(config,dict) or len(config)>32 or len(json.dumps(config,ensure_ascii=False))>8192:
            raise ValueError('模块配置无效。')
        normalized_config={}
        if 'label' in config:
            if not isinstance(config['label'],str) or len(config['label'])>80: raise ValueError('模块名称无效。')
            normalized_config['label']=config['label'].strip()
        if 'variant' in config:
            if config['variant'] not in ('solid','soft','glass','outline'): raise ValueError('模块外壳无效。')
            normalized_config['variant']=config['variant']
        if 'accent' in config:
            if not isinstance(config['accent'],str) or not __import__('re').fullmatch(r'#[0-9a-fA-F]{6}',config['accent']): raise ValueError('模块强调色无效。')
            normalized_config['accent']=config['accent']
        if 'background' in config:
            if not isinstance(config['background'],str) or not __import__('re').fullmatch(r'#[0-9a-fA-F]{6}',config['background']): raise ValueError('模块背景色无效。')
            normalized_config['background']=config['background']
        if 'backgroundNight' in config:
            if not isinstance(config['backgroundNight'],str) or not __import__('re').fullmatch(r'#[0-9a-fA-F]{6}',config['backgroundNight']): raise ValueError('模块黑夜背景色无效。')
            normalized_config['backgroundNight']=config['backgroundNight']
        if 'radius' in config:
            if type(config['radius']) is not int or not 0<=config['radius']<=40: raise ValueError('模块圆角无效。')
            normalized_config['radius']=config['radius']
        if 'opacity' in config:
            if type(config['opacity']) not in (int,float) or not .55<=config['opacity']<=1: raise ValueError('模块透明度无效。')
            normalized_config['opacity']=float(config['opacity'])
        for flag in ('locked','lockedSize','hiddenDesktop','hiddenMobile'):
            if flag in config:
                if type(config[flag]) is not bool: raise ValueError('模块显示设置无效。')
                normalized_config[flag]=config[flag]
        result={'instance_id':iid,'type_id':tid,'config':normalized_config}
        for profile in ('desktop','mobile'):
            geo=item.get(profile)
            if not isinstance(geo,dict) or set(geo)!={'x','y','w','h','z'} or any(type(v) is not int for v in geo.values()):
                raise ValueError('模块位置和尺寸必须是整数。')
            if not (1<=geo['w']<=12 and 3<=geo['h']<=40 and 1<=geo['x']<=13-geo['w'] and 1<=geo['y']<=150 and geo['y']+geo['h']<=181 and 0<=geo['z']<=1000):
                raise ValueError('模块超出画布边界。')
            if not canvas['allow_overlap'] and any(intersects(geo,other[profile]) for other in normalized):
                raise ValueError('请先关闭模块重叠，或开启允许重叠。')
            result[profile]=dict(geo)
        ids.add(iid); types.add(tid); normalized.append(result)
    return {'version':3,'canvas':{'id':canvas_id,'allow_overlap':canvas['allow_overlap']},'instances':normalized}


def default_layout(canvas_id,surface,role):
    items=[]; y=1
    for index,definition in enumerate(catalog(surface,role)):
        if definition.get('entry'): continue
        h=definition['height']; w=definition['width']
        desktop=None
        for row in range(1,151):
            for column in range(1,14-w):
                candidate={'x':column,'y':row,'w':w,'h':h,'z':index}
                if all(not intersects(candidate,item['desktop']) for item in items):
                    desktop=candidate; break
            if desktop: break
        items.append({'instance_id':f"w_{definition['key']}",'type_id':definition['type_id'],'config':{},
                      'desktop':desktop,
                      'mobile':{'x':1,'y':y,'w':12,'h':h,'z':index}})
        y+=h
    return {'version':3,'canvas':{'id':canvas_id,'allow_overlap':False},'instances':items}


def _read(db,key):
    row=db.execute('SELECT value FROM app_settings WHERE key=?',(key,)).fetchone()
    return json.loads(row[0]) if row else None


def load(db,canvas_id,role):
    surface=surface_for(db,canvas_id)
    saved=_read(db,'canvas:'+canvas_id)
    if saved is not None: return validate(saved,canvas_id,surface,role,strict=False), False
    if canvas_id.startswith('identity:'):
        template,_=load(db,'identity-template:'+surface,role)
        result=copy.deepcopy(template); result['canvas']['id']=canvas_id
        return result,True
    result=default_layout(canvas_id,surface,role)
    legacy=_read(db,'learner_layout' if surface=='learner' else 'module_layout:'+surface)
    if legacy:
        desktop=legacy.get('desktop',legacy).get('widgets',{})
        mobile=legacy.get('mobile',{}).get('widgets',{})
        # The old overview did not include OpenList in its grid.
        shift=3 if surface=='overview' and 'openlist' not in desktop and role=='admin' else 0
        for item in result['instances']:
            key=item['type_id'].split('.',1)[1]
            if key in desktop:
                item['desktop']={**desktop[key],'y':desktop[key]['y']+shift,'z':item['desktop']['z']}
        # Place newly registered modules after the old desktop extent.
        bottom=max((g['y']+g['h']+shift for g in desktop.values()),default=1)
        for item in result['instances']:
            key=item['type_id'].split('.',1)[1]
            if key not in desktop and key!='openlist':
                item['desktop']['y']=bottom; bottom+=item['desktop']['h']
        order={k:v.get('order',999) for k,v in mobile.items()}
        ordered=sorted(result['instances'],key=lambda i:order.get(i['type_id'].split('.',1)[1],0 if i['type_id'].endswith('.openlist') else 1000))
        y=1
        for item in ordered:
            key=item['type_id'].split('.',1)[1]; height=mobile.get(key,{}).get('height')
            if height: item['mobile']['h']=max(3,min(40,round(height/44)))
            item['mobile']['y']=y; y+=item['mobile']['h']
        result=validate(result,canvas_id,surface,role)
    return result,False


def save(db,canvas_id,value,role):
    surface=surface_for(db,canvas_id)
    result=validate(value,canvas_id,surface,role)
    db.execute('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
               ('canvas:'+canvas_id,json.dumps(result,separators=(',',':'))))
    return result
