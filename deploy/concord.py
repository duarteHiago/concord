#!/usr/bin/env python3
"""Console do Concord na VPS: `concord` abre o menu (logo, painéis, logs e ações).

Instalado pelo deploy/setup.sh em /usr/local/bin/concord (link para este arquivo: cada deploy atualiza).
Só biblioteca padrão do Python. Rode como root (docker, journalctl e fail2ban pedem).

  concord              menu
  concord status       só a visão geral, uma vez (bom para um ssh rápido)
  concord bloqueios    bloqueios ativos do Concord
"""
import ipaddress
import json
import os
import re
import select
import shutil
import socket
import subprocess
import sys
import termios
import time
import tty
import urllib.error
import urllib.request
from pathlib import Path

# ------------------------------------------------------------------ onde está o Concord

HERE = Path(__file__).resolve().parent
ROOT = Path(os.environ.get("CONCORD_DIR") or (HERE.parent if (HERE.parent / "docker-compose.yml").exists() else "/opt/concord"))
DATA = ROOT / "data"
APP = "http://127.0.0.1:3000"
METRICS = "http://127.0.0.1:9464"

# ------------------------------------------------------------------ cores

COLOR = sys.stdout.isatty() and not os.environ.get("NO_COLOR")


def paint(code):
    return (lambda s: f"\033[{code}m{s}\033[0m") if COLOR else (lambda s: str(s))


bold, dim = paint("1"), paint("2")
blue, coral, green, yellow, red, cyan, white = (
    paint("38;5;33"),
    paint("38;5;209"),
    paint("38;5;42"),
    paint("38;5;220"),
    paint("38;5;203"),
    paint("38;5;87"),
    paint("97"),
)
ANSI = re.compile(r"\033\[[0-9;]*m")


def width(s):
    return len(ANSI.sub("", s))


def pad(s, n):
    return s + " " * max(0, n - width(s))


def cols():
    return shutil.get_terminal_size((100, 30)).columns


def clear():
    if sys.stdout.isatty():
        # limpa também o histórico de rolagem: senão os logos das telas anteriores ficam empilhados em cima
        sys.stdout.write("\033[H\033[2J\033[3J")


# ------------------------------------------------------------------ logo

# letras no estilo "ANSI Shadow", montadas aqui para não desalinhar
GLYPHS = {
    "C": [" ██████╗", "██╔════╝", "██║     ", "██║     ", "╚██████╗", " ╚═════╝"],
    "O": [" ██████╗ ", "██╔═══██╗", "██║   ██║", "██║   ██║", "╚██████╔╝", " ╚═════╝ "],
    "N": ["███╗   ██╗", "████╗  ██║", "██╔██╗ ██║", "██║╚██╗██║", "██║ ╚████║", "╚═╝  ╚═══╝"],
    "R": ["██████╗ ", "██╔══██╗", "██████╔╝", "██╔══██╗", "██║  ██║", "╚═╝  ╚═╝"],
    "D": ["██████╗ ", "██╔══██╗", "██║  ██║", "██║  ██║", "██████╔╝", "╚═════╝ "],
}
# o símbolo: o C azul com o balão coral
SYMBOL = [
    ("   ▄▄██████▄▄   ", ""),
    (" ▄███▀▀    ▀▀█▀ ", ""),
    ("████      ", "▄▄▄▄▄▄▄▄"),
    ("████      ", "█ ● ● ●█"),
    (" ▀███▄▄   ", "▀▀▀▀▀▀▀▀"),
    ("   ▀▀██████▀▀   ", ""),
]


def logo():
    word = ["".join(GLYPHS[ch][i] for ch in "CONCORD") for i in range(6)]
    out = []
    for i in range(6):
        c, bubble = SYMBOL[i]
        sym = blue(c) + coral(bubble)
        out.append("  " + pad(sym, 19) + "  " + (blue(word[i]) if i < 5 else dim(blue(word[i]))))
    return "\n".join(out)


def header(subtitle=""):
    clear()
    if cols() >= 86:
        print(logo())
    else:
        print("  " + blue(bold("C")) + coral(bold("●")) + " " + bold("concord"))
    host = socket.gethostname()
    commit = read(ROOT / "client" / "build-commit.txt").strip() or "?"
    domain = env_value("DOMAIN") or "?"
    print(dim(f"  console da VPS  ·  {domain}  ·  {host}  ·  versão {commit}"))
    if os.geteuid() != 0:
        print(yellow("  ! rodando sem root: docker, logs e fail2ban podem falhar. Use: sudo concord"))
    print()
    if subtitle:
        print("  " + coral("▌") + " " + bold(subtitle))
        print()


# ------------------------------------------------------------------ utilidades


def read(path):
    try:
        return Path(path).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def env_value(key):
    for line in read(ROOT / ".env").splitlines():
        if line.startswith(key + "="):
            return line.split("=", 1)[1].strip()
    return ""


def sh(args, timeout=20, cwd=None):
    """Roda um comando e devolve a saída (vazia se falhar)."""
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=timeout, cwd=cwd or ROOT)
        return r.stdout
    except (OSError, subprocess.SubprocessError):
        return ""


def has(cmd):
    return shutil.which(cmd) is not None


def compose_args():
    """Os arquivos do compose que o deploy usa (o setup.sh grava em .compose-files). Sem eles, o túnel cai (502)."""
    saved = [a for a in read(ROOT / ".compose-files").split() if a]
    if saved:
        return saved
    args = ["-f", "docker-compose.yml"]
    if Path("/etc/cloudflared/config.yml").exists() and (ROOT / "docker-compose.tunnel.yml").exists():
        args += ["-f", "docker-compose.tunnel.yml"]
    if (ROOT / "docker-compose.monitoring.yml").exists() and "prometheus" in sh(["docker", "ps", "--format", "{{.Names}}"]):
        args += ["-f", "docker-compose.monitoring.yml"]
    return args


def compose(*args, timeout=60):
    return sh(["docker", "compose", *compose_args(), *args], timeout=timeout)


def run_live(args):
    """Roda mostrando a saída na tela (para ações e logs ao vivo). Ctrl+C para."""
    try:
        return subprocess.call(args, cwd=ROOT)
    except KeyboardInterrupt:
        print()
        return 130


def http(url, method="GET", headers=None, timeout=4):
    try:
        req = urllib.request.Request(url, method=method, headers=headers or {}, data=b"" if method == "POST" else None)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")
    except (OSError, ValueError):
        return 0, ""


def console_api(path, method="GET"):
    """O app por dentro (bloqueios, resumo), com a chave de data/.console-token."""
    key = read(DATA / ".console-token").strip()
    if not key:
        return None
    status, body = http(METRICS + path, method, {"x-concord-token": key})
    if status != 200:
        return None
    try:
        return json.loads(body)
    except ValueError:
        return None


def metrics():
    """As métricas do app (Prometheus) num dicionário: nome{rótulos} -> valor."""
    status, body = http(METRICS + "/metrics")
    out = {}
    if status != 200:
        return out
    for line in body.splitlines():
        if not line or line[0] == "#":
            continue
        name, _, value = line.rpartition(" ")
        try:
            out[name] = float(value)
        except ValueError:
            pass
    return out


def metric_sum(m, prefix):
    return sum(v for k, v in m.items() if k == prefix or k.startswith(prefix + "{"))


def size(n):
    n = float(n or 0)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024 or unit == "TB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024


def ago(ts):
    if not ts:
        return "nunca"
    s = max(0, time.time() - ts)
    if s < 60:
        return f"há {s:.0f} s"
    if s < 3600:
        return f"há {s / 60:.0f} min"
    if s < 86400:
        return f"há {s / 3600:.1f} h"
    return f"há {s / 86400:.1f} dias"


def until(ts):
    s = ts - time.time()
    if s <= 0:
        return dim("acabou")
    return f"por {s / 60:.0f} min" if s < 3600 else f"por {s / 3600:.1f} h"


def bar(frac, n=24):
    frac = max(0.0, min(1.0, frac))
    full = round(frac * n)
    color = green if frac < 0.7 else yellow if frac < 0.9 else red
    return color("█" * full) + dim("░" * (n - full)) + f" {frac * 100:4.0f}%"


def ok(flag, good="ok", bad="falhou"):
    return green("● " + good) if flag else red("● " + bad)


def section(title):
    print("  " + cyan(bold(title)))


def row(label, value):
    print("    " + pad(dim(label), 22) + str(value))


def table(headers, rows, colors=None):
    if not rows:
        print("    " + dim("(nada)"))
        return
    widths = [max(width(str(h)), *(width(str(r[i])) for r in rows)) for i, h in enumerate(headers)]
    print("    " + "  ".join(dim(pad(str(h), widths[i])) for i, h in enumerate(headers)))
    for r in rows:
        print("    " + "  ".join(pad(str(c), widths[i]) for i, c in enumerate(r)))


def ask(prompt):
    try:
        return input("  " + coral(prompt) + " ").strip()
    except (EOFError, KeyboardInterrupt):
        print()
        return ""


def confirm(what):
    return ask(f"{what}? [s/N]").lower() in ("s", "sim", "y")


def pause():
    ask("enter para voltar")


def wait_key(seconds):
    """Espera uma tecla por até `seconds` (modo ao vivo). Devolve a tecla ou ''."""
    if not sys.stdin.isatty():
        time.sleep(seconds)
        return ""
    fd = sys.stdin.fileno()
    old = termios.tcgetattr(fd)
    try:
        tty.setcbreak(fd)
        ready, _, _ = select.select([sys.stdin], [], [], seconds)
        return sys.stdin.read(1) if ready else ""
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)


def panel(title, draw, actions=None):
    """Mostra um painel. enter atualiza, a = ao vivo (a cada 3 s), 0 volta; `actions` = {tecla: (rótulo, função)}."""
    actions = actions or {}
    live = False
    while True:
        header(title)
        try:
            draw()
        except Exception as e:  # um painel com problema não derruba o console inteiro
            print("    " + red(f"este painel deu erro: {type(e).__name__}: {e}"))
        print()
        extra = "  ".join(f"{coral('[' + k + ']')} {v[0]}" for k, v in actions.items())
        mode = green("ao vivo (qualquer tecla para)") if live else f"{coral('[a]')} ao vivo"
        print("  " + "  ".join(filter(None, [extra, f"{coral('[enter]')} atualizar", mode, f"{coral('[0]')} voltar"])))
        if live:
            if wait_key(3):
                live = False
            continue
        choice = ask("concord ❯").lower()
        if choice in ("0", "q", "voltar"):
            return
        if choice == "a":
            live = True
        elif choice in actions:
            actions[choice][1]()
            pause()


def menu(title, items):
    """Menu numerado (estilo das ferramentas do Kali). items = [(tecla, rótulo, dica, função)]."""
    while True:
        header(title)
        for key, label, hint, _ in items:
            print(f"   {coral('[' + key + ']')} {pad(bold(label), 16)} {dim(hint)}")
        print(f"   {coral('[0]')} {'Sair' if title == '' else 'Voltar'}")
        print()
        choice = ask("concord ❯")
        if choice in ("0", "q", "sair", "voltar"):
            return
        for key, _, _, fn in items:
            if choice == key:
                try:
                    fn()
                except Exception as e:  # nada derruba o console: mostra o erro e volta ao menu
                    print("  " + red(f"deu erro: {type(e).__name__}: {e}"))
                    pause()
                break


# ------------------------------------------------------------------ dados


def containers():
    """Containers do Concord: nome, serviço, estado, saúde, status."""
    out = []
    for line in compose("ps", "-a", "--format", "json").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            items = json.loads(line)
        except ValueError:
            continue
        for c in items if isinstance(items, list) else [items]:
            out.append(c)
    return out


def container_stats():
    stats = {}
    for line in sh(["docker", "stats", "--no-stream", "--format", "{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}"], timeout=15).splitlines():
        parts = line.split("\t")
        if len(parts) == 3:
            stats[parts[0]] = (parts[1], parts[2].split(" / ")[0])
    return stats


def meminfo():
    info = {}
    for line in read("/proc/meminfo").splitlines():
        k, _, v = line.partition(":")
        info[k] = int(v.split()[0]) * 1024 if v.split() else 0
    return info


def uptime():
    try:
        s = float(read("/proc/uptime").split()[0])
    except (IndexError, ValueError):
        return "?"
    d, s = divmod(int(s), 86400)
    h, s = divmod(s, 3600)
    return f"{d}d {h}h {s // 60}min"


def f2b_banned():
    if not has("fail2ban-client"):
        return None
    out = sh(["fail2ban-client", "status", "sshd"])
    m = re.search(r"Banned IP list:\s*(.*)", out)
    total = re.search(r"Total banned:\s*(\d+)", out)
    return {"ips": m.group(1).split() if m else [], "total": int(total.group(1)) if total else 0}


def ssh_events(since="24 hours ago"):
    out = sh(["journalctl", "-u", "ssh", "-u", "sshd", "--since", since, "-o", "short-iso", "--no-pager"], timeout=30)
    failed, accepted = {}, []
    for line in out.splitlines():
        m = re.search(r"(?:Failed \w+ for (?:invalid user )?(\S+)|Invalid user (\S+)) from (\S+)", line)
        if m:
            ip = m.group(3)
            user = m.group(1) or m.group(2)
            cur = failed.setdefault(ip, {"n": 0, "users": set(), "last": ""})
            cur["n"] += 1
            cur["users"].add(user)
            cur["last"] = line[:19]
            continue
        m = re.search(r"Accepted (\w+) for (\S+) from (\S+)", line)
        if m:
            accepted.append((line[:19].replace("T", " "), m.group(2), m.group(3), m.group(1)))
    return failed, accepted


def ufw_blocks(since="24 hours ago"):
    out = sh(["journalctl", "-k", "--since", since, "--no-pager", "-o", "cat"], timeout=30)
    by_ip, by_port = {}, {}
    for line in out.splitlines():
        if "UFW BLOCK" not in line:
            continue
        src = re.search(r"SRC=(\S+)", line)
        dpt = re.search(r"DPT=(\d+)", line)
        if src:
            by_ip[src.group(1)] = by_ip.get(src.group(1), 0) + 1
        if dpt:
            by_port[dpt.group(1)] = by_port.get(dpt.group(1), 0) + 1
    return by_ip, by_port


def du(path):
    out = sh(["du", "-sb", str(path)], timeout=60)
    try:
        return int(out.split()[0])
    except (IndexError, ValueError):
        return 0


# ------------------------------------------------------------------ painéis


def draw_overview():
    m = metrics()
    status, body = http(APP + "/health")
    health = {}
    try:
        health = json.loads(body) if status == 200 else {}
    except ValueError:
        pass
    domain = env_value("DOMAIN")
    site, _ = http(f"https://{domain}/health", timeout=6) if domain else (0, "")
    resumo = console_api("/concord/resumo") or {}

    section("CONCORD")
    row("app (local)", ok(status == 200, f"no ar · {health.get('version', '?')} · {health.get('uptimeSec', 0) // 60} min de pé", "fora do ar"))
    row(f"site ({domain or '?'})", ok(site == 200, "respondendo", f"erro {site or 'sem resposta'}"))
    row("online agora", f"{bold(int(metric_sum(m, 'concord_users_online')))} pessoas · {int(metric_sum(m, 'concord_sockets'))} conexões")
    row("em call", f"{int(metric_sum(m, 'concord_voice'))}")
    if resumo:
        row("últimas 24 h", f"{resumo['contasNovas24h']} contas novas · {resumo['mensagens24h']} mensagens · {resumo['servidoresNovos24h']} servidores")
    print()

    section("SISTEMA")
    mem = meminfo()
    total, avail = mem.get("MemTotal", 0), mem.get("MemAvailable", 0)
    load = os.getloadavg()
    ncpu = os.cpu_count() or 1
    disk = shutil.disk_usage("/")
    row("ligado há", uptime())
    row("carga (1/5/15 min)", f"{load[0]:.2f} {load[1]:.2f} {load[2]:.2f}  " + dim(f"({ncpu} CPUs)") + (red("  pesado") if load[0] > ncpu else ""))
    row("memória", bar((total - avail) / total if total else 0) + dim(f"  {size(total - avail)} de {size(total)}"))
    row("disco /", bar(disk.used / disk.total) + dim(f"  {size(disk.used)} de {size(disk.total)}"))
    print()

    section("CONTAINERS")
    cs = containers()
    bad = [c for c in cs if c.get("State") != "running" or c.get("Health") in ("unhealthy", "starting")]
    row("rodando", f"{len(cs) - len(bad)} de {len(cs)}" if cs else red("docker não respondeu"))
    for c in bad:
        row("  " + c.get("Service", "?"), red(f"{c.get('State')} {c.get('Health') or ''} · {c.get('Status', '')}"))
    print()

    section("SEGURANÇA")
    if resumo:
        row("bloqueios do Concord", f"{bold(resumo['bloqueiosAtivos'])} ativos · {resumo['bloqueios24h']} nas últimas 24 h")
    f2b = f2b_banned()
    row("fail2ban (SSH)", f"{len(f2b['ips'])} IPs banidos agora · {f2b['total']} no total" if f2b else yellow("não instalado"))
    failed, accepted = ssh_events()
    row("SSH 24 h", f"{sum(v['n'] for v in failed.values())} senhas erradas de {len(failed)} IPs · {len(accepted)} entradas")
    print()

    section("BACKUP")
    last = metric_sum(m, "concord_backup_last_timestamp_seconds")
    off = metric_sum(m, "concord_backup_offsite_timestamp_seconds")
    row("último backup", (green if last and time.time() - last < 36 * 3600 else red)(ago(last)) + dim(f"  {size(metric_sum(m, 'concord_backup_last_size_bytes'))}"))
    row("cópia fora da VPS", ago(off) if off else dim("não configurada"))


def draw_containers():
    cs = containers()
    stats = container_stats()
    rows = []
    for c in sorted(cs, key=lambda c: c.get("Service", "")):
        name = c.get("Name", "")
        state, health = c.get("State", "?"), c.get("Health") or ""
        good = state == "running" and health in ("", "healthy")
        cpu, mem = stats.get(name, ("-", "-"))
        restarts = sh(["docker", "inspect", "-f", "{{.RestartCount}}", name]).strip() or "?"
        rows.append(
            (
                bold(c.get("Service", "?")),
                (green if good else red)(f"● {state}{' · ' + health if health else ''}"),
                c.get("Status", ""),
                cpu,
                mem,
                red(restarts) if restarts not in ("0", "?") else dim(restarts),
            )
        )
    table(["serviço", "estado", "status", "CPU", "memória", "reinícios"], rows)
    print()
    print("    " + dim("compose: docker compose " + " ".join(compose_args())))


def draw_blocks(active=True):
    blocks = console_api(f"/concord/blocks?{'ativos=1&' if active else ''}limite=60")
    if blocks is None:
        print("    " + red("não deu para ler os bloqueios do app (o app está no ar? existe data/.console-token?)"))
        return
    rows = []
    for b in blocks:
        state = coral(until(b["until"] / 1000)) if b["active"] else dim("liberado" if b["releasedAt"] else "acabou")
        rows.append((dim(f"#{b['id']}"), b["label"], cyan(b["ip"] or "?"), b["username"] or dim("-"), b["count"], ago(b["lastAt"] / 1000), state))
    table(["id", "limite", "IP", "conta", "vezes", "última", "bloqueado"], rows)
    if not active and blocks:
        top = {}
        for b in blocks:
            if b["ip"]:
                top[b["ip"]] = top.get(b["ip"], 0) + b["count"]
        print()
        section("IPs QUE MAIS FORAM BARRADOS (7 dias)")
        table(["IP", "tentativas barradas"], [(cyan(ip), n) for ip, n in sorted(top.items(), key=lambda x: -x[1])[:10]])


def draw_fail2ban():
    f2b = f2b_banned()
    if f2b is None:
        print("    " + yellow("fail2ban não está instalado (o próximo deploy instala)."))
        return
    row("banidos agora", bold(len(f2b["ips"])))
    row("banidos no total", f2b["total"])
    print()
    table(["IP banido no SSH"], [(cyan(ip),) for ip in f2b["ips"]])


def draw_ssh():
    failed, accepted = ssh_events()
    section("SENHAS ERRADAS NO SSH (24 h)")
    rows = sorted(failed.items(), key=lambda x: -x[1]["n"])[:15]
    table(["IP", "tentativas", "usuários tentados", "última"], [(cyan(ip), red(v["n"]), ", ".join(sorted(v["users"]))[:40], v["last"].replace("T", " ")) for ip, v in rows])
    print()
    section("QUEM ENTROU NO SSH (24 h)")
    table(["quando", "usuário", "de onde", "como"], [(a[0], bold(a[1]), cyan(a[2]), a[3]) for a in accepted[-10:]])


def draw_firewall():
    by_ip, by_port = ufw_blocks()
    if not by_ip:
        print("    " + dim("nenhum bloqueio do firewall registrado nas últimas 24 h (ou o log do ufw está desligado)."))
        return
    section("IPs BARRADOS PELO FIREWALL (24 h)")
    table(["IP", "pacotes"], [(cyan(ip), n) for ip, n in sorted(by_ip.items(), key=lambda x: -x[1])[:12]])
    print()
    section("PORTAS MAIS PROCURADAS")
    table(["porta", "pacotes"], [(p, n) for p, n in sorted(by_port.items(), key=lambda x: -x[1])[:10]])


def draw_storage():
    disk = shutil.disk_usage("/")
    section("DISCO")
    row("/", bar(disk.used / disk.total) + dim(f"  livre: {size(disk.free)}"))
    print()
    section("DADOS DO CONCORD (data/)")
    parts = [("banco", DATA / "concord.db"), ("anexos e imagens", DATA / "uploads"), ("backups", DATA / "backups"), ("downloads do app", DATA / "downloads"), ("diagnósticos", DATA / "diagnostics"), ("denúncias", DATA / "reports")]
    sizes = [(label, du(p)) for label, p in parts if p.exists()]
    total = du(DATA) or 1
    for label, n in sizes:
        row(label, pad(size(n), 10) + " " + dim("▇" * max(1, round(n / total * 30))))
    row("total", bold(size(total)))
    print()
    section("BACKUPS")
    files = sorted((DATA / "backups").glob("concord-*.db.gz")) if (DATA / "backups").exists() else []
    table(["arquivo", "tamanho", "quando"], [(f.name, size(f.stat().st_size), ago(f.stat().st_mtime)) for f in files[-8:]])
    print()
    section("DOCKER")
    for line in sh(["docker", "system", "df"]).splitlines():
        print("    " + dim(line))


# ------------------------------------------------------------------ logs


def colorize(line):
    low = line.lower()
    if re.search(r"error|erro|fatal|exception|✖|failed|falhou", low):
        return red(line)
    if re.search(r"warn|aviso|!!|recusad", low):
        return yellow(line)
    return line


def show_log(title, args, follow_args=None, grep=None):
    def draw():
        out = sh(args, timeout=30)
        lines = [l for l in out.splitlines() if not grep or re.search(grep, l, re.I)]
        for line in lines[-60:]:
            print("  " + colorize(line[: cols() - 3]))
        if not lines:
            print("    " + dim("(vazio)"))

    actions = {}
    if follow_args:
        actions["f"] = ("seguir ao vivo (Ctrl+C para)", lambda: run_live(follow_args))
    panel(title, draw, actions)


def logs_menu():
    c = ["docker", "compose", *compose_args()]
    menu(
        "Logs",
        [
            ("1", "Concord", "o app (servidor)", lambda: show_log("Logs do Concord", [*c, "logs", "--tail", "200", "--no-color", "app"], [*c, "logs", "-f", "--tail", "30", "app"])),
            ("2", "Só os erros", "do app, último dia", lambda: show_log("Erros do Concord", [*c, "logs", "--since", "24h", "--no-color", "app"], grep=r"error|erro|warn|fatal|✖|!!|recusad")),
            ("3", "Caddy", "o proxy", lambda: show_log("Logs do Caddy", [*c, "logs", "--tail", "200", "--no-color", "caddy"], [*c, "logs", "-f", "--tail", "30", "caddy"])),
            ("4", "LiveKit", "voz e vídeo", lambda: show_log("Logs do LiveKit", [*c, "logs", "--tail", "200", "--no-color", "livekit"], [*c, "logs", "-f", "--tail", "30", "livekit"])),
            ("5", "Túnel", "cloudflared", lambda: show_log("Logs do túnel da Cloudflare", ["journalctl", "-u", "cloudflared", "-n", "200", "--no-pager"], ["journalctl", "-u", "cloudflared", "-f", "-n", "30"])),
            ("6", "Sistema", "avisos e erros da VPS", lambda: show_log("Avisos e erros do sistema (24 h)", ["journalctl", "-p", "warning", "--since", "24 hours ago", "--no-pager", "-n", "200"])),
        ],
    )


# ------------------------------------------------------------------ ações


def valid_ip(s):
    try:
        ipaddress.ip_address(s)
        return True
    except ValueError:
        return False


def act_restart_app():
    if confirm("Reiniciar o app (quem está em call cai por alguns segundos)"):
        run_live(["docker", "compose", *compose_args(), "restart", "app"])


def act_up_all():
    print("  " + dim("docker compose " + " ".join(compose_args()) + " up -d  +  restart caddy"))
    if confirm("Subir todos os containers de novo (com os arquivos certos do compose)"):
        run_live(["docker", "compose", *compose_args(), "up", "-d"])
        run_live(["docker", "compose", *compose_args(), "restart", "caddy"])


def act_backup():
    if confirm("Fazer o backup do banco agora"):
        run_live(["docker", "compose", *compose_args(), "exec", "-T", "app", "node", "src/cli.ts", "backup"])


def act_release():
    draw_blocks(True)
    print()
    n = ask("número do bloqueio para liberar (ex.: 12):").lstrip("#")
    if not n.isdigit():
        return
    if confirm(f"Liberar o bloqueio #{n}"):
        print("  " + (green("liberado.") if console_api(f"/concord/blocks/{n}/liberar", "POST") is not None else red("não achei esse bloqueio (ou já foi liberado).")))


def act_ban():
    ip = ask("IP para banir no SSH:")
    if not valid_ip(ip):
        print("  " + red("IP inválido."))
        return
    if confirm(f"Banir {ip} no SSH"):
        run_live(["fail2ban-client", "set", "sshd", "banip", ip])


def act_unban():
    f2b = f2b_banned() or {"ips": []}
    if f2b["ips"]:
        print("  " + dim("banidos: " + ", ".join(f2b["ips"])))
    ip = ask("IP para desbanir no SSH:")
    if not valid_ip(ip):
        print("  " + red("IP inválido."))
        return
    if confirm(f"Desbanir {ip}"):
        run_live(["fail2ban-client", "set", "sshd", "unbanip", ip])


def account_action(cmd, what):
    user = ask("nome de usuário (sem @):").lstrip("@")
    if not re.fullmatch(r"[A-Za-z0-9_.]{1,32}", user):
        print("  " + red("nome inválido."))
        return
    if ask(f"{what} de @{user}. Digite o nome de novo para confirmar:").lstrip("@") != user:
        print("  " + dim("cancelado."))
        return
    run_live(["docker", "compose", *compose_args(), "exec", "-T", "app", "node", "src/cli.ts", cmd, user])


def act_prune():
    if confirm("Apagar as imagens Docker que nenhum container usa (libera disco)"):
        run_live(["docker", "image", "prune", "-f"])


def actions_menu():
    def wrap(fn):
        def go():
            header("Ações")
            fn()
            pause()

        return go

    menu(
        "Ações",
        [
            ("1", "Reiniciar o app", "só o container do Concord", wrap(act_restart_app)),
            ("2", "Subir tudo", "up -d com os arquivos certos + Caddy", wrap(act_up_all)),
            ("3", "Backup agora", "banco em data/backups", wrap(act_backup)),
            ("4", "Liberar bloqueio", "do Concord (login, cadastro, flood)", wrap(act_release)),
            ("5", "Banir IP", "no SSH (fail2ban)", wrap(act_ban)),
            ("6", "Desbanir IP", "no SSH (fail2ban)", wrap(act_unban)),
            ("7", "Senha temporária", "para uma conta", wrap(lambda: account_action("reset-password", "Senha temporária"))),
            ("8", "Desligar 2FA", "de uma conta que perdeu o celular", wrap(lambda: account_action("disable-2fa", "Desligar o 2FA"))),
            ("9", "Limpar imagens", "Docker antigas", wrap(act_prune)),
        ],
    )


def security_menu():
    release = {"l": ("liberar um", act_release)}
    menu(
        "Segurança",
        [
            ("1", "Bloqueios", "ativos agora no Concord", lambda: panel("Bloqueios ativos do Concord", lambda: draw_blocks(True), release)),
            ("2", "Histórico", "bloqueios dos últimos 7 dias", lambda: panel("Bloqueios do Concord (7 dias)", lambda: draw_blocks(False), release)),
            ("3", "fail2ban", "IPs banidos no SSH", lambda: panel("fail2ban (SSH)", draw_fail2ban, {"b": ("banir", act_ban), "d": ("desbanir", act_unban)})),
            ("4", "SSH", "senhas erradas e quem entrou", lambda: panel("Acessos ao SSH", draw_ssh)),
            ("5", "Firewall", "o que o ufw barrou", lambda: panel("Firewall (ufw)", draw_firewall)),
        ],
    )


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd in ("-h", "--help", "ajuda"):
        print(__doc__)
        return
    if cmd == "status":
        header("Visão geral")
        draw_overview()
        return
    if cmd == "bloqueios":
        header("Bloqueios ativos do Concord")
        draw_blocks(True)
        return
    try:
        menu(
            "",
            [
                ("1", "Visão geral", "app, sistema, containers, segurança, backup", lambda: panel("Visão geral", draw_overview)),
                ("2", "Containers", "estado, CPU, memória, reinícios", lambda: panel("Containers", draw_containers)),
                ("3", "Segurança", "bloqueios do Concord, fail2ban, SSH, firewall", security_menu),
                ("4", "Logs", "Concord, Caddy, LiveKit, túnel, sistema", logs_menu),
                ("5", "Armazenamento", "disco, banco, anexos, backups", lambda: panel("Armazenamento", draw_storage)),
                ("6", "Ações", "reiniciar, backup, liberar e banir", actions_menu),
            ],
        )
    except KeyboardInterrupt:
        print()
    clear()


if __name__ == "__main__":
    main()
