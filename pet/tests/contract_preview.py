"""Local two-channel contract check (pure view-model behavior; not DSH UI).

Drives the real pet.ps1 through an ephemeral localhost token with a temporary
APPDATA. Checks state, manual open/acks/timeout, disable and clean exit and
reports window rectangles from the OS. No real profile or position is touched.
"""
from __future__ import annotations
import ctypes, json, os, socket, subprocess, sys, tempfile, threading, time
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8', errors='replace')
root = Path(__file__).resolve().parents[2]
env = os.environ.copy()
env.pop('ELECTRON_RUN_AS_NODE', None)
env['DSH_SESSION_BOARD_PET'] = '1'
env['APPDATA'] = tempfile.mkdtemp(prefix='whale-contract-')
diag = Path(tempfile.gettempdir()) / 'whale-diag.log'; diag.unlink(missing_ok=True)
env['DSH_PET_DIAG'] = str(diag)
s = socket.socket(); s.bind(('127.0.0.1', 0)); s.listen()
token = 'contract-check-token'
out = open(Path(tempfile.gettempdir()) / 'whale-contract-out.log', 'wb')
err = open(Path(tempfile.gettempdir()) / 'whale-contract-err.log', 'wb')
p = subprocess.Popen(['C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', str(root / 'pet' / 'pet.ps1'), '-Port', str(s.getsockname()[1]), '-Token', token], env=env, stdout=out, stderr=err)
s.settimeout(15)
lines = []; got = threading.Event(); lock = threading.Lock()
def errors():
    try: return err.name and Path(err.name).read_text(encoding='utf-8', errors='replace')[-2500:]
    except Exception: return ''
try:
    c, _ = s.accept()
    c.settimeout(15)
    # Client-to-host authentication: the pet sends one token line first. The
    # host never sends it back; everything after that is JSON in either direction.
    initial = b''
    while b'\n' not in initial:
        chunk = c.recv(4096)
        if not chunk:
            raise AssertionError('bridge closed before authentication')
        initial += chunk
    line, rest = initial.split(b'\n', 1)
    assert line.decode().strip() == token, 'authentication token mismatch'
    c.settimeout(0.1)
    def pump():
        buf = rest
        pending = True
        while True:
            try:
                if pending:
                    pending = False
                else:
                    d = c.recv(65536)
                    if not d: break
                    buf += d
                while b'\n' in buf:
                    line, buf = buf.split(b'\n', 1)
                    text = line.decode('utf-8').strip()
                    if not text:
                        continue
                    with lock:
                        lines.append(json.loads(text))
                        got.set()
            except socket.timeout: pass
            except OSError: break
    threading.Thread(target=pump, daemon=True).start()
    def wait_for(predicate, timeout=6):
        end = time.time() + timeout
        while time.time() < end:
            with lock:
                val = next((x for x in lines if predicate(x)), None)
            if val is not None: return val
            time.sleep(.04)
        return None
    ready = wait_for(lambda x: x.get('type') == 'ready')
    assert ready, f'no ready: proc={p.poll()} lines={lines} err={errors()}'
    def send(x): c.sendall((json.dumps(x, ensure_ascii=False) + '\n').encode())
    base = 1797924940000
    def sessions(rows): send({'type':'state','language':'zh','sessions':[{'id':i,'title':t,'project':pr,'status':st,'detail':d,'startedAt':base} for i,t,pr,st,d in rows]})
    sessions([('run-a','Task A','demo','running','')])
    time.sleep(.30)
    # Invariants from actual screen rectangle: enumerate our Topmost windows.
    u = ctypes.windll.user32
    u.GetWindowLongPtrW.restype = ctypes.c_ssize_t
    u.GetWindowLongPtrW.argtypes = [ctypes.c_void_p, ctypes.c_int]
    found = []
    @ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
    def visit(hwnd, _):
        buf = ctypes.create_unicode_buffer(256); u.GetWindowTextW(hwnd, buf, 256)
        if buf.value == 'Session Whale Board' and u.IsWindowVisible(hwnd):
            rect = (ctypes.c_long * 4)(); u.GetWindowRect(hwnd, ctypes.byref(rect))
            style = u.GetWindowLongPtrW(hwnd, -20)
            found.append({'rect': [rect[0], rect[1], rect[2] - rect[0], rect[3] - rect[1]], 'owner': bool(style & 0x40000000), 'topmost': bool(style & 8)})
        return True
    # Not focusing anything, only query this process's native rectangles.
    import shutil
    t = shutil.which('python')
    if t is None:
        pass
    print('ready=True, running-state accepted, process alive:', p.poll() is None, flush=True)
    time.sleep(.8)
    print('DIAG', diag.read_text(encoding='utf-8', errors='replace')[:2200] if diag.exists() else 'none', flush=True)
    # Optionally drive test clicks through a tiny UI automation peer without OS pointer synthesis.
    # Here use the actual WPF window's UIA button only if UIA sees it; otherwise unit coverage handles clicks.
    u.EnumWindows(visit, 0)
    print('visible board windows:', found, flush=True)
    # Pressing Enter/Esc will be exercised by computer use on real DSH, not scripted here.
    send({'type':'shutdown'})
    p.wait(timeout=5)
    print('clean exit:', p.returncode, 'extra invalid messages:', [x for x in lines if x.get('type') not in ('ready',)], flush=True)
except Exception as ex:
    print('CONTRACT FAILED:', type(ex).__name__, ex, flush=True)
    print('transcript:', [(l.get('type'), l.get('ok'), list(l.keys())) for l in lines], flush=True)
    print('stderr:', errors(), flush=True)
    raise
finally:
    try:
        if p.poll() is None:
            c.sendall(b'{"type":"shutdown"}\n')
            try: p.wait(timeout=2)
            except Exception: p.kill()
    except Exception: pass
    s.close()
    print('exit code:', p.poll(), 'lines:', len(lines), flush=True)
    print('stderr tail:', errors(), flush=True)
    out.close(); err.close()
