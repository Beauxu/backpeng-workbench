# Backon / EkkoHand 客户端：macOS 权限四坑

> 2026-11-16 从 v1.1.0 排到 v1.1.7，四个独立 bug 叠在一起，症状全部表现为
> 「我明明授权了，它却说没授权」。记录在此，避免重复踩。

## 1. 签名机制：ad-hoc 的授权是一次性的

macOS TCC 记录授权时匹配的是 **designated requirement**：

| 签名方式 | DR 内容 | 重新打包后 |
|---|---|---|
| ad-hoc (`codesign -s -`) | cdhash（二进制哈希） | **授权作废**，必须重勾 |
| 指纹证书 | 证书 + Bundle ID | 保持不变，授权继承 |

所以自签名证书（哪怕是自己签的 `Backon Code Signing`）就够用，关键在**稳定**。

证书必须在钥匙串里设「始终信任」，否则 TCC 不认为签名有效。

## 2. `AXIsProcessTrusted` 不在 Quartz 里

```
Quartz            → CGPreflightScreenCaptureAccess ✅、AXIsProcessTrusted ❌
ApplicationServices → AXIsProcessTrusted ✅、AXIsProcessTrustedWithOptions ✅
```

只从 Quartz 取 → `getattr` 返回 None → 自检返回 None → 界面显示「识别不到」。
而屏幕录制检测恰好能取到，于是出现「屏幕录制 True、辅助功能 None」的诡异组合。

正确查法（依次试探）：

```python
for modname in ("ApplicationServices", "HIServices", "Quartz"):
    mod = __import__(modname)
    fn = getattr(mod, "AXIsProcessTrusted", None)
    if fn: break
```

CI 依赖要显式装 `pyobjc-framework-ApplicationServices`。

## 3. detritus：验签失败意味着授权无法绑定

zip 解压会带进 `com.apple.FinderInfo` / `com.apple.quarantine` 等扩展属性：

```
codesign --verify --deep --strict Backon.app
→ resource fork, Finder information, or similar detritus not allowed
```

**验签失败的 app，TCC 拒绝把辅助功能授权绑定上去**——用户在系统设置里勾了，
app 里查依然是 False。这是最隐蔽的一环。

处置：

- 构建时 `xattr -cr dist/Backon.app`，删 `.DS_Store`，再签名
- 分发优先 dmg（挂载后拖到「应用程序」，不产生属性）
- app 启动时自愈：`has_detritus()` → `fix_detritus()`，结果写进「连接诊断」

## 4. OpenSSL 3 导出的 p12，macOS 不认

默认参数导出的是 `PBES2 / PBKDF2 / AES-256-CBC / hmacWithSHA256`。macOS Security 框架不支持，
`security import` 报：

```
SecKeychainItemImport: MAC verification failed during PKCS12 import (wrong password?)
```

**这个报错文案是错的**——密码没错，是封装算法不支持。正确导出：

```bash
openssl pkcs12 -export -inkey key.pem -in cert.pem -name "Backon Code Signing" \
  -certpbe PBE-SHA1-3DES -keypbe PBE-SHA1-3DES -macalg sha1 \
  -passout pass:"$PW" -out backon-mac.p12
```

## 两个 GUI 侧教训

| 现象 | 原因 | 修法 |
|---|---|---|
| 引导窗「闪一下就消失」 | `NSPanel.hidesOnDeactivate` 默认 YES，打开系统设置抢走焦点即隐藏 | `panel.setHidesOnDeactivate_(False)` |
| `overriding existing Objective-C class` | PyObjC 类定义在函数里，每次调用重复注册 | 类放模块顶层，实例状态用属性传 |

## CI 防线（关键）

我（Agent）在 Linux 容器里开发，无法运行 macOS GUI，用户被迫当测试机——
这是 v1.1.1→v1.1.6 反复翻车的结构性原因。现在 CI 承担两类检查：

1. **API 冒烟** `mac/smoke_ui.py`：逐项 `hasattr` 校验用到的每个 AppKit selector，
   并真实调用 `AXIsProcessTrusted()` 断言返回 bool（构建失败早于分发）
2. **分发物复验**：解包 zip 后再跑一次 `codesign --verify`，输出 `ZIP_VERIFY_OK`
   才允许发布

对 GUI 真实行为（窗口是否可见、拖拽是否生效）CI 仍无能为力，只能真机确认。

## 当前可用基线

**Backon v1.1.7**（2026-11-16）

- 证书签名 `Backon Code Signing`，`Authority=Backon Code Signing`、`VERIFY_OK`
- 依赖齐全（Cocoa / Quartz / ApplicationServices）
- 分发：dmg 优先，zip 备选
- 自检：屏幕录制 True、辅助功能 True/False（不再是 None）
