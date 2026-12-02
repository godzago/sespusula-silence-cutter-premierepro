"""Local media decoding and worker lifecycle for Premiere Jump Cut."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parent
PYTHON = Path(sys.executable)
US = 1_000_000
CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class UserError(Exception):
    pass


class Cancelled(UserError):
    pass


def load_json(path: Path) -> dict:
    try:
        value = json.loads(path.read_text(encoding='utf-8-sig'))
    except (OSError, UnicodeError, ValueError) as exc:
        raise UserError(f'JSON okunamadı: {path}\n{exc}') from exc
    if not isinstance(value, dict):
        raise UserError(f'Motor verisi tanınmadı: {path}')
    return value


def atomic_json(path: Path, data: dict) -> None:
    fd, name = tempfile.mkstemp(prefix=path.name + '.', suffix='.tmp', dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as stream:
            json.dump(data, stream, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
            stream.flush()
            os.fsync(stream.fileno())
        # Windows readers/antivirus can briefly hold a handle without delete sharing.
        for attempt in range(8):
            try:
                os.replace(name, path)
                break
            except PermissionError:
                if attempt==7:
                    raise
                time.sleep(.01*(attempt+1))
    finally:
        Path(name).unlink(missing_ok=True)


def ffmpeg_executable() -> str:
    binaries = ROOT / "vendor/imageio_ffmpeg/binaries"
    exe = next(iter(sorted(binaries.glob("ffmpeg*.exe"))), None)
    if not exe:
        raise UserError("Pakette FFmpeg bulunamadı.")
    return str(exe)


def run_media(args: list[str], cancel: threading.Event, expected_duration: int | None = None) -> str:
    if cancel.is_set():
        raise Cancelled('İşlem iptal edildi.')
    with tempfile.TemporaryFile() as log, tempfile.TemporaryFile() as progress:
        proc = subprocess.Popen([ffmpeg_executable(), '-nostdin', '-hide_banner', '-progress', 'pipe:1', *args],
                                stdin=subprocess.DEVNULL, stdout=progress, stderr=log,
                                creationflags=CREATE_NO_WINDOW)
        try:
            while proc.poll() is None:
                if cancel.wait(0.1):
                    raise Cancelled('İşlem iptal edildi.')
            log.seek(0, 2)
            if log.tell() > 32 * 1024 * 1024:
                raise UserError('Ses analiz günlüğü çok büyük. Daha kısa bir aralık seçin.')
            log.seek(0)
            output = log.read().decode('utf-8', 'replace')
            if proc.returncode:
                raise UserError('Medya okunamadı:\n' + output[-1600:])
            if expected_duration is not None:
                progress.seek(0)
                elapsed = re.findall(rb'out_time_us=(\d+)', progress.read())
                if not elapsed or int(elapsed[-1]) < expected_duration-50_000:
                    raise UserError('Ses dosyası zaman çizelgesindeki aralıktan kısa veya çözümlenemedi. Medyayı kontrol edin.')
            return output
        finally:
            if proc.poll() is None:
                proc.kill()
            proc.wait()


def run_worker(tasks: list[dict], cancel: threading.Event, progress) -> dict:
    if cancel.is_set():
        raise Cancelled('İşlem iptal edildi.')
    if not PYTHON.is_file():
        raise UserError('Yerel konuşma ortamı bulunamadı. Kurulum betiğini çalıştırın.')
    with tempfile.TemporaryDirectory(prefix='sessizlik-ai-') as temp:
        request=Path(temp)/'request.json';log=Path(temp)/'worker.log';status=Path(temp)/'status.json'
        atomic_json(request,{'tasks':tasks,'status':str(status)})
        env=os.environ.copy()
        env.update(HF_HUB_OFFLINE='1',HF_HUB_DISABLE_TELEMETRY='1',TOKENIZERS_PARALLELISM='false',OMP_NUM_THREADS='4')
        with log.open('wb') as output:
            proc=subprocess.Popen([str(PYTHON), "-B", str(ROOT / "premiere_vad_worker.py"), str(request)],
                                  stdin=subprocess.DEVNULL,stdout=output,stderr=output,env=env,creationflags=CREATE_NO_WINDOW)
            previous=''
            try:
                while proc.poll() is None:
                    if cancel.wait(.12):
                        raise Cancelled('İşlem iptal edildi.')
                    if status.exists():
                        try:
                            current=load_json(status).get('message','')
                            if current!=previous:
                                progress(current);previous=current
                        except UserError:
                            pass
                if cancel.is_set():
                    raise Cancelled('İşlem iptal edildi.')
                if proc.returncode:
                    detail=log.read_text(encoding='utf-8',errors='replace')[-1800:]
                    raise UserError('Yerel konuşma analizi tamamlanamadı:\n'+detail)
                return load_json(status) if status.exists() else {}
            finally:
                if proc.poll() is None:
                    # Windows venv launchers can own another Python process.
                    # Stop descendants too, then wait until inference has stopped.
                    import psutil
                    try:children=psutil.Process(proc.pid).children(recursive=True)
                    except psutil.NoSuchProcess:children=[]
                    for child in reversed(children):
                        try:child.kill()
                        except psutil.NoSuchProcess:pass
                    if proc.poll() is None:proc.kill()
                    psutil.wait_procs(children,timeout=3)
                proc.wait()

