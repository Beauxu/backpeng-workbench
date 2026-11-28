# IP 直连 HTTPS 证书（47.88.53.79）

2026-11-16 落地。目标：`https://47.88.53.79` 可正常访问（浏览器无警告），
同时 `http://47.88.53.79` 保持原样，**不做 http→https 跳转**。

## 结论
Let's Encrypt 自 2026-01 起正式签发 **IP 地址证书**（`shortlived` profile，160 小时 ≈ 6.7 天）。
浏览器与系统信任 LE 根，因此无需在客户端导入任何自签 CA。

## 生产落点
| 项 | 路径 / 值 |
|---|---|
| ACME 客户端 | `/opt/certbot-ip`（venv，certbot **5.10.0**，46M；与系统 certbot 2.9.0 完全隔离） |
| 证书配置目录 | `/etc/letsencrypt-ip`（`--config-dir`），系统 certbot 看不到、互不干扰 |
| 证书 | `/etc/letsencrypt-ip/live/ip-47.88.53.79/fullchain.pem` |
| 私钥 | `/etc/letsencrypt-ip/live/ip-47.88.53.79/privkey.pem` |
| SAN | `IP Address:47.88.53.79`（critical），issuer `Let's Encrypt / YE2` |
| 有效期 | 2026-11-16 08:53 → 2026-11-22 16:52 GMT |
| HTTP-01 webroot | `/var/www/acme`（0666 免锁 → www-data） |
| 80 端口块 | `/etc/nginx/conf.d/hand-ip.conf`（新增 `location ^~ /.well-known/acme-challenge/`） |
| 443 端口块 | `/etc/nginx/conf.d/hand-ip-443.conf`，`listen 443 ssl http2 **default_server**` |
| 续期 | `certbot-ip.timer`（每日 03:17 / 15:17，RandomizedDelay 300s），renew 成功后 `systemctl reload nginx` |

## 为什么 443 要 default_server
IP 直连时客户端**不发 SNI**，nginx 只能用 default_server 的证书。域名
`work.backpeng.com` 有 SNI，仍走 `work-backpeng.conf` 的块拿域名证书，实测互不影响。
代价：不带 SNI 的旧客户端访问域名时会拿到 IP 证书（现代客户端无此问题）。

## 验证记录（2026-11-16）
- `curl https://47.88.53.79/hand/poll` → `ssl_verify_result=0`，TLS1.3，issuer LE YE2
- `curl http://47.88.53.79/hand/poll` → 404，**无 301/308**，不强跳 ✓
- `curl --resolve work.backpeng.com:443:127.0.0.1 https://work.backpeng.com/` → 200，证书 CN=work.backpeng.com ✓
- `POST https://47.88.53.79/hand/pair` → 400「配对码已过期」（业务响应，链路已通到 hub:8770）✓
- 恢复工作台入口后复测：`http://47.88.53.79/` 与 `https://47.88.53.79/` 均 200（`<title>backon</title>`，32835B）
- 静态资源：`/app.js?v=20261116c-ui34`、`/app.css`、`/design-tokens.css` 均 200
- 登录接口：两协议下带同源 Origin 均返回 401「账号或密码不正确」，说明 Origin 校验（动态同源、无域名白名单）与鉴权链路正常 ✓
- `/ekko/` 返回 401（需登录态），非 404 ✓
- `certbot renew --dry-run` → all simulated renewals succeeded ✓
- `nginx -t` 通过；nginx / wb-stack / ekko-hand-hub 均 active

## 80 / 443 的放行面（2026-11-16 09:56 起修正）
两者都是：工作台整站（`proxy_pass 41389`）+ `/hand/{pair,poll,result}`（独立限速与体积限制）+ ACME challenge。
> 历史：09:50 之前 `location /` 是 `return 404`，导致 `http://47.88.53.79` 打不开工作台；
> 已恢复为代理工作台。`/rpc` 仍未对外（hub 的 rpc 只在 loopback）。
> 备份：`/srv/workbench/backups/ip-web-20261116T015644Z/`

## 回滚
```
systemctl disable --now certbot-ip.timer
rm -f /etc/nginx/conf.d/hand-ip-443.conf
# 若要连 80 块的 acme location 一起撤：
cp /srv/workbench/backups/ip-tls-20261116T015036Z/hand-ip.conf /etc/nginx/conf.d/hand-ip.conf
nginx -t && nginx -s reload
```
/opt/certbot-ip 与 /etc/letsencrypt-ip 可留可删，不影响其它服务。

## 待定
- EkkoHand.app 目前仍走 `http://47.88.53.79`。切 https 需改客户端 + 重新打包（v1.0.4）。
- 6 天证书依赖续期；若 timer 连续失败，App 会在 11-22 后握手失败（http 仍可用，不受影响）。
