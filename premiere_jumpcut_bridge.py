"""Local silence detector for the Premiere Jump Cut panel."""

from pathlib import Path
import msvcrt
import sys
import tempfile
import threading
import time
import uuid

from premiere_audio import US, atomic_json, load_json, run_media, run_worker


def detect_speech(clips, work, progress):
    speech = []
    tasks = []
    cancel = threading.Event()
    for index, clip in enumerate(clips):
        path = Path(clip["path"])
        start, source, duration = (clip[key] for key in ("start", "source", "duration"))
        if not path.is_absolute() or not path.is_file():
            raise ValueError("Mikrofon klibinin yerel medya dosyası bulunamadı.")
        if any(type(value) is not int or value < 0 for value in (start, source, duration)) or not duration:
            raise ValueError("Mikrofon klibinin zaman aralığı geçersiz.")
        wav = work / f"{index}.wav"
        result = work / f"{index}.json"
        progress(f"Ses hazırlanıyor ({index + 1}/{len(clips)})")
        run_media([
            "-ss", f"{source / US:.6f}", "-i", str(path),
            "-t", f"{duration / US:.6f}", "-map", "0:a:0",
            "-vn", "-ar", "16000", "-c:a", "pcm_s16le", str(wav),
        ], cancel, expected_duration=duration)
        tasks.append({"wav": str(wav), "result": str(result), "duration_us": duration})
    if tasks:
        run_worker(tasks, cancel, progress)
    for clip, task in zip(clips, tasks):
        for start, end in load_json(Path(task["result"]))["speech_us"]:
            speech.append([clip["start"] + start, clip["start"] + end])
    return speech


def serve(folder):
    folder.mkdir(exist_ok=True)
    print("SesPusula Premiere motoru hazır. Bu pencere açık kalmalı.", flush=True)
    heartbeat = folder / "motor.json"
    busy = threading.Event()
    stop = threading.Event()

    def publish_heartbeat():
        while not stop.is_set():
            try:
                atomic_json(heartbeat, {"seen": time.time(), "version": 3, "busy": busy.is_set()})
            except OSError:
                pass
            stop.wait(2)

    monitor = threading.Thread(target=publish_heartbeat, daemon=True)
    monitor.start()
    try:
        process_jobs(folder, busy)
    finally:
        stop.set()
        monitor.join()


def process_jobs(folder, busy):
    while True:
        for request in sorted(folder.glob("*.ready")):
            try:
                if uuid.UUID(request.stem).hex != request.stem:
                    continue
            except ValueError:
                continue
            response = request.with_suffix(".result")
            if response.exists():
                request.unlink(missing_ok=True)
                continue
            progress = request.with_suffix(".progress")
            busy.set()
            try:
                job = load_json(request.with_suffix(".json"))
                operation = job.get("operation")
                def report(message):
                    atomic_json(progress, {"message": message, "seen": time.time()})
                with tempfile.TemporaryDirectory(prefix="ses-pusula-premiere-") as temp:
                    if operation != "silence":
                        raise ValueError("Jump Cut motoru isteği tanınmadı.")
                    result = {"speech": detect_speech(job["clips"], Path(temp), report)}
            except Exception as exc:
                result = {"error": str(exc)}
            finally:
                busy.clear()
            atomic_json(response, result)
            request.unlink(missing_ok=True)
        time.sleep(0.5)


if __name__ == "__main__":
    try:
        folder = Path(__file__).resolve().parent / "premiere-jobs"
        folder.mkdir(exist_ok=True)
        with (folder / "motor.lock").open("a+b") as lock:
            lock.seek(0)
            try:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                sys.exit("Ses Pusula motoru zaten çalışıyor.")
            serve(folder)
    except KeyboardInterrupt:
        sys.exit(0)

