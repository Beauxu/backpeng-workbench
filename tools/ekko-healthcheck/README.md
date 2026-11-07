# Ekko health probe

Ekko has been observed wedging without exiting: process alive, port in LISTEN,
`RSS` and `CPU` normal, but the libuv loop stops accepting connections. On
2026-11-07 this produced ~3 hours of `{"error":"Upstream unavailable"}` while
systemd reported the stack as healthy, because `Restart=on-failure` only fires
when the unit dies — a wedge never does.

`ekko-healthcheck.sh` probes `127.0.0.1:18782/api/health` every 2 minutes.
Any HTTP status means the loop is alive; only `000` (timeout / refused) counts
as a failure. Three consecutive failures restart `wb-stack.service`, then a
10 minute cooldown suppresses further restarts.

## Install

    install -m 755 ekko-healthcheck.sh /srv/workbench/scripts/
    install -m 644 ekko-healthcheck.service /etc/systemd/system/
    install -m 644 ekko-healthcheck.timer  /etc/systemd/system/
    systemctl daemon-reload
    systemctl enable --now ekko-healthcheck.timer

## Inspect

    systemctl list-timers ekko-healthcheck.timer
    journalctl -t ekko-healthcheck -n 20
    cat /run/ekko-healthcheck/fails

## Remove

    systemctl disable --now ekko-healthcheck.timer
    rm /etc/systemd/system/ekko-healthcheck.{service,timer}
    rm /srv/workbench/scripts/ekko-healthcheck.sh
    systemctl daemon-reload

Nothing else on the host is modified; the probe only reads a local port.
