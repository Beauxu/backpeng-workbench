# EkkoHand · Windows 与 Android（2026-11-17）

## 一句话

Mac 版的协议没动，新写了两个「手」：Windows 原生客户端（.exe + 托盘）和
Android 原生客户端（APK + 无障碍 + 截屏授权）。两者都走同一套
`/pair` → `/poll` → `/result`，能力名与桌面端一致。

## 产物

| 平台 | 文件 | 构建 |
| --- | --- | --- |
| Windows x64 | `EkkoHand-win64.zip`（解压后双击 `EkkoHand.exe`） | GitHub Actions `windows-latest` + PyInstaller onedir |
| Android | `EkkoHand-android.apk`（debug 签名，可直接装） | GitHub Actions `ubuntu-latest` + AGP 8.5.2 / Gradle 8.7 |

CI 在 `Beauxu/ekkohand`（私有仓库）：
- `.github/workflows/build-windows.yml` → `ekkohand-win-v*` tag 挂 Release
- `.github/workflows/build-android.yml` → `ekkohand-android-v*` tag 挂 Release
- 诊断日志：Windows 推 `ci-log-win`，Android 推 `ci-log`（mac 也用 `ci-log`，
  所以 Windows 单独一个分支，避免互相 force push 覆盖）

## Windows 实现要点

- 输入：`user32.SendInput`。鼠标点按/拖拽/滚轮按虚拟桌面坐标归一化
  （`SM_XVIRTUALSCREEN` / `SM_CXVIRTUALSCREEN`），多屏和截图坐标系一致。
- 键盘：`KEYEVENTF_UNICODE` 逐字符发送，中文/emoji 直接可用；组合键走 VK 码。
- 应用：`Get-StartApps`（PowerShell，输出写临时文件按 UTF-8 读，避免中文乱码）
  + `Start-Process shell:AppsFolder\<AppID>`。
- 命令：默认 `cmd.exe /c`（前置 `chcp 65001`），`shell=powershell` 时走
  `powershell -NoProfile -Command` 并设 `[Console]::OutputEncoding`。
- 界面：tkinter 面板 + pystray 托盘；关窗缩托盘，托盘「退出」才退；
  `Local\EkkoHandSingleton` 互斥量防重复启动；可选 `HKCU\...\Run` 开机启动。
- 日志：`%LOCALAPPDATA%\Backon\Backon.log`。
- 控件级定位（UIA）：`window.list` / `ui.tree` / `ui.find` / `ui.invoke` 四个方法，
  借系统自带的 .NET UIA（`Add-Type -AssemblyName UIAutomationClient`，走
  `powershell.exe` 5.1），不引 pywinauto/pywin32，打包体积不变。
  坐标点击会随 DPI 缩放飘，按 Name/AutomationId 找到控件再点更稳；
  `ui.invoke` 直接触发 Invoke/Toggle/Select/SetValue/ExpandCollapse 模式，完全不依赖坐标。
  每次调用多约 0.4–0.8s（起 PowerShell 的开销），换来稳定性。
- 限制：目标程序以管理员身份运行时，EkkoHand 也要以管理员运行（UIPI）。

## Android 实现要点

- 零第三方依赖：`HttpURLConnection` + 内置 `org.json`，APK ~810 KB。
- 截屏：`MediaProjection` + `ImageReader` + `VirtualDisplay`。
  **Android 14 顺序**：先 `registerCallback`，再 `createVirtualDisplay`；
  前台服务必须先带 `mediaProjection` 类型，再 `getMediaProjection`。
- 输入：`AccessibilityService.dispatchGesture` 做点击/拖拽/滑动；
  `performGlobalAction` 做返回/主页/最近任务/通知栏/锁屏。
- 文本输入：`ACTION_SET_TEXT` 写焦点输入框，失败回退「剪贴板 + ACTION_PASTE」。
- 应用：`queryIntentActivities(ACTION_MAIN/CATEGORY_LAUNCHER)` 列，
  `getLaunchIntentForPackage` 启动。
- 文件：只开放 app 私有目录（`~` = `filesDir`，另含 `getExternalFilesDir`），
  路径逃逸会被 canonical 校验拦掉。
- 明确不支持：`script.run`（无 root，不为这个要 root）、`fs.delete/move`。
- 无法绕过的限制：手机重启后截屏授权失效，需回 App 再点一次；
  密码框/安全键盘拒绝无障碍写入；支付类界面可能被系统黑屏。

## 安全

- token 只在本机（Windows：`%LOCALAPPDATA%\Backon\device.json`；
  Android：SharedPreferences），服务器只存哈希。
- 没有隐藏进程/守护复活：Android 是用户可见前台服务，Windows 是托盘程序。
- 所有动作仍需 Ekko 会话审批；hand 通道禁止 kill Ekko / hand_hub（护栏在服务端）。

## 已知待办

1. Android release 签名：构建脚本已支持（`android/app/build.gradle.kts` 读
   `ANDROID_KEYSTORE_PATH` 等环境变量，CI 从 secrets 解码）。**还差把密钥填进
   GitHub Secrets**，否则退回 debug 签名，升级安装会因签名不同需要先卸载。
   步骤见下面「Release 签名」一节。
2. Windows 没有代码签名证书，首次运行有 SmartScreen 提示（「更多信息」→「仍要运行」）。
3. Android 端 `input.scroll` 是按屏幕比例估算的滑动距离，不同 App 手感会差，
   需要真机调。
4. 生产 `/hand` 走 https 与 nginx 白名单；Android 的 `usesCleartextTraffic=false`，
   如果临时指到 http 的测试 hub 会连不上（要改 Host 配置，别改明文放行）。

## Release 签名

已经生成好一套签名材料（`android/signing/ekkohand-release.p12`，PKCS12，
证书 `CN=EkkoHand`，有效期 27 年），**不入 git**（`.gitignore` 已挡）。

要让它进 CI，在 GitHub 私有仓库 `Beauxu/ekkohand` 的
Settings → Secrets and variables → Actions 里加三个 secret：

| Secret | 值 |
| --- | --- |
| `ANDROID_KEYSTORE_B64` | `base64 -w0 ekkohand-release.p12` 的输出（单行） |
| `ANDROID_KEYSTORE_PASSWORD` | 生成时设的密码 |
| `ANDROID_KEY_ALIAS` | `ekkohand` |

加完之后，`Build Android APK` 工作流会自动出 `assembleRelease` 的 APK，
并且**同一套 key 能一直覆盖升级**。没配这三个 secret 时工作流退回 debug，
仍然能装，但每次换 key 都要先卸载。

**已配置完成（2026-11-17）**：三条 secret 已加，CI 实测走 `assembleRelease`，
APK 622 KB（v1.0.1 / versionCode 2），`apksigner verify` 报
`CN=EkkoHand, O=Backpeng`，证书 SHA-256 指纹
`49:13:50:25:4A:09:C4:DA:58:C5:D3:71:08:69:DC:6D:C0:04:EB:80:23:34:EE:4D:76:F1:81:A7:45:34:DE:92`
（与本地 `.p12` 一致，有效期至 2054-04-03）。以后版本改 `versionCode` 递增即可覆盖升级。

⚠️ 这套 key 丢了就再也签不出「同身份」的升级包，只能让用户卸载重装。
把 `.p12` 和密码另存一份到密码管理器。也**不要**提交进任何公开仓库。

## 上线状态（2026-11-17）

已改：

| 文件 | 变化 | 客户端要不要重装 |
| --- | --- | --- |
| `control/manifest.py` | 1.3.0 → 1.4.0，新增 `hand.window_list` / `hand.ui_tree` / `hand.ui_find` / `hand.ui_invoke` | 不用 |
| `control/handlers.py` | 四个新 handler（`ui.invoke` 有 diff + dry_run） | 不用 |
| `hand/mcp_server.py` | 0.2.0 → 0.3.0，映射成 `list_windows` / `ui_tree` / `find_element` / `ui_action` | 不用 |
| `hand/agent.py` | 1.1.8 → 1.1.9，Windows 侧 UIA 实现 | **Windows 端要更新** |
| `android/app/build.gradle.kts` + CI | release 签名支持，无 secret 时用临时 key 自检 | 要 |

预览已验证：`/api/control/manifest` 返回 1.4.0（40 项）；hand MCP server
`tools/list` 返回 21 个工具，含 `list_windows` / `ui_tree` / `find_element` / `ui_action`。
CI 已验证：Android 构建成功；release 签名链路用临时 keystore 自检通过；
Windows 包（1.1.9）构建成功。

**生产尚未同步**。要让线上生效，需要把上面三个 `.py` 推到生产并重启
`wb-stack`（会连带重启 Ekko 与 OpenList）。这属于「代码修改」，等明确指令再做。
