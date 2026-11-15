# EkkoHand — 把自己这台电脑交给 Ekko 当手

三个部件，全部**零第三方依赖**（只用 python3 标准库 + 系统自带截屏命令）：

| 文件 | 跑在哪 | 作用 |
|---|---|---|
| `hub.py` | 服务器（127.0.0.1:8770） | 终端注册表、配对、任务下发、状态、审计 |
| `mcp_server.py` | 服务器（Ekko 以 stdio 拉起） | 把 hand 能力暴露成 MCP 工具给 Ekko |
| `agent.py` | **你自己的电脑** | 连 hub 领任务、执行截屏、回结果 |

当前 P1 能力：`screenshot`（可缩放）、`list_devices`。就这两个，故意先小。

## 一、服务器侧（已跑通）

```sh
cd 工作台项目/hand
python3 hub.py                       # 前台；日志在 logs/hub.log
# 或后台：
setsid python3 hub.py > logs/hub.log 2>&1 < /dev/null &

curl -s http://127.0.0.1:8770/paircode    # 拿 6 位配对码（10 分钟有效）
curl -s http://127.0.0.1:8770/terminals   # 看设备与在线状态
```

Ekko 侧注册（预览与生产各自的 `studio/.ekko/config/config.json`，在
`mcp.profiles.default.servers` 下）：

```json
"hand": {
  "type": "stdio",
  "command": "/usr/bin/python3",
  "args": ["<绝对路径>/工作台项目/hand/mcp_server.py"],
  "env": { "HAND_HUB_URL": "http://127.0.0.1:8770" },
  "enabled": true
}
```

配置是**每次 run 现读**的，改完不需要重启 Ekko。Ekko 的「Settings → MCP」
里会显示 `hand / stdio / Custom / Connected`。

## 二、Mac 侧

```sh
# 1. 把 hand/ 目录拷到 Mac（只需 agent.py 一个文件也够）
# 2. 配对（配对码从上一步 /paircode 拿）
python3 agent.py --pair 123456 --name "Macbook Pro"

# 3. 自检（不连 hub，看截图能不能出）
python3 agent.py --selftest

# 4. 常驻（Ctrl-C 退出，断了会自己退避重连）
python3 agent.py
```

**第一次会弹「屏幕录制」授权**：系统设置 → 隐私与安全性 → 屏幕录制 → 勾上
Terminal（或你运行它的宿主）。不授权的话截出来只有桌面壁纸，没有窗口内容。

token 存 `~/.ekkohand/device.json`（0600），hub 只留 sha256。

## 三、协议（P1 现实版）

设备端**长轮询** `POST /poll`，不是 WSS。理由：Mac 上 python3 开箱即跑，
不用 pip install 任何东西；截屏这种任务对秒级延迟不敏感。
代价是一个 poll 最多挂 25 秒，交接延迟 0–25 秒。P2 若需要实时再换 WSS。

- 心跳 = 轮询本身；hub 判离线阈值 90s
- 离线不改派：绑定设备离线时直接失败，`mcp_server` 会明确告知模型
- 任务被取出后若响应发送失败（连接早断），hub 会**放回队首**，不丢任务

## 四、已知缺口（P2 待办）

1. **截图进了模型上下文，但聊天界面不显示图片**。模型能准确描述画面内容
   （已实测：它说出了 Trash / File System / Home 和右上角时钟），但用户看不到
   缩略图，只能看到工具卡片。要在 Ekko 的工具卡片里渲染 image content。
2. hub 目前是手工后台进程，容器重启就没了，需要纳入守护。
3. 只有 `screenshot`：`shell`、`read_file`、`write_file`、`computer_act`
   等还没做（命名会镜像 box 云电脑，切换终端不换工具名）。
4. 终端选择器（会话级绑定、离线置灰）是 P2，见 `EKKOHAND_DESIGN.md` 第十二节。
5. 公网入口：设备现在只能连 `127.0.0.1`，要连真机得有一个 `wss/https` 入口
   （生产 nginx location 或独立端口），**需要单独决定**，P1 没碰生产。