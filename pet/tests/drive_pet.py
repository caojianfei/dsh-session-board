"""Local loopback harness for previewing the whale without touching DSH state.

Starts the same PowerShell file the Host launches with an ephemeral localhost
port and preview token. Reads JSON lines from stdin and allows screenshot/state
checks by another tool. Shutdown closes only this spawned process. The preview
does not write a saved position during ordinary runs (its working dir differs).
"""
from __future__ import annotations
import json, os, socket, subprocess, sys, threading, time
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8', errors='backslashreplace')
root = Path(__file__).resolve().parents[2]
env = os.environ.copy()
env.pop('ELECTRON_RUN_AS_NODE', None)
env['DSH_SESSION_BOARD_PET'] = '1'
env['DSH_PET_TRACE'] = str(Path(os.environ['TEMP']) / 'whale-drive-trace.log')
Path(env['DSH_PET_TRACE']).unlink(missing_ok=True)
if os.environ.get('PET_PREVIEW_PROFILE'):
    # Optional isolated AppData for exercising settings/dragged-position flows.
    env['APPDATA'] = os.environ['PET_PREVIEW_PROFILE']
s = socket.socket()
s.bind(('127.0.0.1', 0))
s.listen(1)
s.settimeout(15)
token = 'preview-only-token'
log = Path(os.environ['TEMP']) / 'whale-preview-out.log'
err = log.with_suffix('.err')
with open(log, 'wb') as out, open(err, 'wb') as es:
    env['DSH_PET_DIAG'] = str(Path(os.environ['TEMP']) / 'whale-diag.log')
    Path(env['DSH_PET_DIAG']).unlink(missing_ok=True)
    proc = subprocess.Popen(['C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', str(root / 'pet' / 'pet.ps1'), '-Port', str(s.getsockname()[1]), '-Token', token], stdout=out, stderr=es, env=env)
    conn = None
    try:
        conn, _ = s.accept()
        conn.settimeout(0.1)
        buf = b''
        # The bridge echoes the one-time auth line through its reader. Ignore
        # it before handling any application messages; never send it again.
        deadline = time.time() + 4
        while token.encode() + b'\n' not in buf and time.time() < deadline:
            try:
                buf += conn.recv(4096)
            except socket.timeout:
                pass
        if token.encode() + b'\n' in buf:
            buf = buf.split(token.encode() + b'\n', 1)[1]
        def recv(timeout):
            global buf
            end = time.time() + timeout
            while time.time() < end:
                try:
                    chunk = conn.recv(65536)
                    if not chunk:
                        return None
                    buf += chunk
                    while b'\n' in buf:
                        line, buf = buf.split(b'\n', 1)
                        print('PET>', line.decode('utf-8'), flush=True)
                except socket.timeout:
                    pass
            return True
        # Initial ready, if it starts cleanly.
        if len(sys.argv) > 1:
            script_lines = Path(sys.argv[1]).read_text(encoding='utf-8').splitlines()
        else:
            script_lines = sys.stdin
        for line in script_lines:
            try:
                msg = json.loads(line)
            except Exception:
                continue
            if msg.get('type') == 'state':
                conn.sendall((json.dumps(msg, ensure_ascii=False) + '\n').encode())
            elif msg.get('type') == 'wait':
                recv(float(msg.get('seconds', 1)))
                continue
            elif msg.get('type') == 'ack':
                # optional direct test-only acknowledgement for preview
                conn.sendall((json.dumps({'type':'openResult','requestId':msg['requestId'],'ok':msg.get('ok',True),'error':''})+'\n').encode())
                continue
            elif msg.get('type') == 'quit':
                conn.sendall(b'{"type":"shutdown"}\n')
                recv(0.6)
                break
            recv(0.15)
        if proc.poll() is None:
            try:
                conn.sendall(b'{"type":"shutdown"}\n')
            except Exception:
                pass
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.terminate()
    except Exception as ex:
        print('HARNESS', type(ex).__name__, str(ex), flush=True)
        if proc.poll() is None:
            proc.terminate()
    finally:
        # A client-side disconnect must not leave a whale behind.
        if proc.poll() is None:
            try:
                proc.wait(timeout=1.5)
            except subprocess.TimeoutExpired:
                try: proc.terminate()
                except Exception: pass
                try: proc.wait(timeout=2)
                except subprocess.TimeoutExpired: proc.kill()
        try:
            if conn is not None:
                conn.close()
        except Exception:
            pass
        s.close()
    print('EXIT', proc.poll(), flush=True)
    print('STDOUT', log.read_text(errors='replace')[-3000:], flush=True)
    print('STDERR', err.read_text(encoding='utf-8', errors='replace')[-4000:], flush=True)
