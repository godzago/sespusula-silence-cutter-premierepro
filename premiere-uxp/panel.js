const premiere = require("premierepro");
const { localFileSystem: fs } = require("uxp").storage;
const { applyJumpCut } = require("./jumpcut.js");
const element = id => document.getElementById(id);
const status = (message, state = "") => {
  const line = element("status");
  line.textContent = message;
  line.className = state;
};
const micros = time => Math.round(time.seconds * 1000000);
const controls = ["connect", "refresh", "audio", "cut"];
let folder;
let displayedSequence;

let run;
const stages = ["Hazırlık", "Ses analizi", "Sekans düzenleme", "Doğrulama"];

function clockText(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function drawProgress() {
  const elapsed = Date.now() - run.started;
  const idle = Date.now() - run.updated;
  element("stage").textContent = run.finished || `${run.step}/4 · ${stages[run.step - 1]}`;
  element("elapsed").textContent = clockText(elapsed);
  element("progress-fill").style.width = `${run.finished === "Tamamlandı" ? 100 : (run.step - 1) * 25 + 12.5}%`;
  element("progress-track").className = run.finished === "İşlem durdu" ? "failed" : "";
  element("activity").textContent = run.finished ? "" :
    run.step === 2 && idle >= 20000 ?
      `${clockText(idle)} boyunca yeni analiz adımı gelmedi. ${run.motorLive === true ? "Motor yanıt veriyor." :
        run.motorLive === false ? "Motor sinyali kesildi." : "Motor durumu bilinmiyor."}` :
    idle >= 20000 ? `${clockText(idle)} boyunca yeni düzenleme adımı gelmedi.` :
    run.step === 2 && !run.motorMessage ? "Motorun ilk yanıtı bekleniyor." :
    `Son güncelleme ${clockText(idle)} önce`;
}

function step(number, message) {
  run.step = number;
  run.updated = Date.now();
  status(message);
  drawProgress();
}

async function active() {
  const project = await premiere.Project.getActiveProject();
  const sequence = await project?.getActiveSequence();
  if (!sequence) throw new Error("Premiere'de bir sekans aç.");
  return { project, sequence };
}

async function refresh() {
  const { sequence } = await active();
  const menu = element("audio");
  menu.textContent = "";
  for (let index = 0; index < await sequence.getAudioTrackCount(); index++) {
    const track = await sequence.getAudioTrack(index);
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = `A${index + 1} · ${track.name}`;
    menu.appendChild(option);
  }
  displayedSequence = String(sequence.guid);
  const saved = localStorage.getItem("audio");
  if (saved !== null && Number(saved) < menu.options.length) menu.value = saved;
  status(`${sequence.name} · Temiz mikrofon kanalını seç.`);
}

async function snapshot(sequence) {
  const index = element("audio").value;
  if (String(sequence.guid) !== displayedSequence || index === "") {
    throw new Error("Sekansı yenile ve temiz mikrofon kanalını seç.");
  }
  const track = await sequence.getAudioTrack(Number(index));
  const clips = [];
  for (const item of await track.getTrackItems(premiere.Constants.TrackItemType.CLIP, false)) {
    const clipStart = micros(await item.getStartTime());
    const start = clipStart;
    const end = micros(await item.getEndTime());
    if (start >= end || await item.isDisabled()) continue;
    const speed = await item.getSpeed();
    if (![1, 100].includes(speed) || await item.isSpeedReversed()) {
      throw new Error("İlk sürüm normal hızdaki mikrofon kliplerini destekliyor.");
    }
    const inPoint = micros(await item.getInPoint());
    const sourceLength = micros(await item.getOutPoint()) - inPoint;
    if (Math.abs(sourceLength - (micros(await item.getEndTime()) - clipStart)) > 2000) {
      throw new Error("Mikrofon klibinin kaynak ve sekans süreleri uyuşmuyor.");
    }
    const media = premiere.ClipProjectItem.cast(await item.getProjectItem());
    const path = await media?.getMediaFilePath();
    if (!path) throw new Error("Mikrofon kanalında yerel dosyaya bağlı düz klip kullan.");
    clips.push({ path, start, source: inPoint, duration: end - start });
  }
  if (!clips.length) throw new Error("Bu kanalda seçili aralıkta ses klibi yok.");
  clips.sort((a, b) => a.start - b.start);
  if (clips.some((clip, i) => i && clips[i - 1].start + clips[i - 1].duration > clip.start)) {
    throw new Error("Mikrofon kanalında üst üste gelen klipler var.");
  }
  return clips;
}

async function read(entry, name) {
  let file;
  try { file = await entry.getEntry(name); } catch (_) { return null; }
  return JSON.parse(await file.read());
}

async function connectedJobs() {
  if (!folder) {
    const token = localStorage.getItem("motorFolder");
    if (token) {
      try { folder = await fs.getEntryForPersistentToken(token); } catch (_) {}
    }
  }
  if (!folder) {
    // The installed Windows panel can find this workspace without a folder picker.
    for (const url of ["file:/E:/SesPusulaPortablePremierPro", "file:///E:/SesPusulaPortablePremierPro"]) {
      try {
        folder = await fs.getEntryWithUrl(url);
        break;
      } catch (_) {}
    }
  }
  if (!folder) throw new Error("Motor klasörü olarak Premiere-JumpCut-Motoru.cmd dosyasının bulunduğu klasörü seç.");
  let jobs;
  try { jobs = await folder.getEntry("premiere-jobs"); } catch (_) {
    throw new Error("Seçilen klasörde motor bulunamadı. Premiere-JumpCut-Motoru.cmd dosyasının bulunduğu ana klasörü seç.");
  }
  const motor = await read(jobs, "motor.json");
  if (!motor || Date.now() - motor.seen * 1000 > 12000) {
    throw new Error("Motor hazır değil veya başka bir kayıt işliyor. Premiere-JumpCut-Motoru.cmd penceresini kontrol et.");
  }
  if (motor.version !== 3) throw new Error("Motoru kapat ve güncel Premiere-JumpCut-Motoru.cmd ile yeniden aç.");
  return { jobs, motor };
}

async function showMotorStatus() {
  try {
    const { motor } = await connectedJobs();
    status(motor.busy ? "Motor bir analiz işliyor." :
      "Motor bağlı. Mikrofon kanalını seç ve Jump Cut uygula.", "ready");
  } catch (error) {
    status(error.message || String(error), "error");
  }
}

async function motorRequest(job) {
  const { jobs } = await connectedJobs();
  const id = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  const request = await jobs.createFile(id + ".json");
  await request.write(JSON.stringify(job));
  const ready = await jobs.createFile(id + ".ready");
  await ready.write("ready");
  step(2, "Analiz isteği motora gönderildi.");
  const deadline = Date.now() + 2 * 60 * 60 * 1000;
  let nextHeartbeat = 0;
  while (Date.now() < deadline) {
    const result = await read(jobs, id + ".result");
    if (result) {
      for (const suffix of [".json", ".progress", ".result"]) {
        try { await (await jobs.getEntry(id + suffix)).delete(); } catch (_) {}
      }
      if (result.error) throw new Error(result.error);
      return result;
    }
    const progress = await read(jobs, id + ".progress");
    if (progress?.message && (progress.seen ?? progress.message) !== run.motorUpdate) {
      run.motorUpdate = progress.seen ?? progress.message;
      run.motorMessage = progress.message;
      step(2, progress.message);
    }
    if (Date.now() >= nextHeartbeat) {
      const motor = await read(jobs, "motor.json");
      run.motorLive = typeof motor?.busy === "boolean" ? Date.now() - motor.seen * 1000 < 12000 : undefined;
      nextHeartbeat = Date.now() + 2000;
    }
    await new Promise(resolve => setTimeout(resolve, 600));
  }
  throw new Error("Motor iki saat içinde sonuç döndürmedi.");
}

async function jumpCut() {
  const { project, sequence } = await active();
  const clips = await snapshot(sequence);
  const { speech } = await motorRequest({ operation: "silence", clips });
  step(3, "Analiz tamamlandı. Sekans hazırlanıyor…");
  const current = await active();
  if (String(current.project.guid) !== String(project.guid) ||
      String(current.sequence.guid) !== String(sequence.guid) ||
      JSON.stringify(await snapshot(current.sequence)) !== JSON.stringify(clips)) {
    throw new Error("Sekans veya mikrofon klipleri değişti. İşlemi yeniden çalıştır.");
  }
  const count = await applyJumpCut(premiere, project, sequence, speech, (message, verifying) =>
    step(verifying ? 4 : 3, message));
  if (count) {
    try { await refresh(); } catch (_) {}
  }
  status(count ? `${count} sessizlik aralığı çıkarıldı. Jump Cut kopyası açıldı.` :
    "Çıkarılabilecek sessizlik bulunamadı.", "ready");
}

function action(id, handler) {
  element(id).addEventListener("click", async () => {
    for (const key of controls) element(key).disabled = true;
    const isCut = id === "cut";
    let timer;
    if (isCut) {
      run = { started: Date.now() };
      element("progress").hidden = false;
      step(1, "Mikrofon klipleri okunuyor…");
      timer = setInterval(drawProgress, 500);
    }
    try {
      await handler();
      if (isCut) run.finished = "Tamamlandı";
    } catch (error) {
      if (isCut) run.finished = "İşlem durdu";
      status(error.message || String(error), "error");
    }
    finally {
      if (isCut) {
        clearInterval(timer);
        drawProgress();
      }
      for (const key of controls) element(key).disabled = false;
    }
  });
}

element("audio").addEventListener("change", () => localStorage.setItem("audio", element("audio").value));
action("refresh", async () => { await refresh(); await showMotorStatus(); });
action("connect", async () => {
  const selection = await fs.getFolder();
  if (!selection) {
    status("Klasör seçimi iptal edildi.");
    return;
  }
  folder = selection;
  try { localStorage.setItem("motorFolder", await fs.createPersistentToken(folder)); } catch (_) {}
  await showMotorStatus();
});
action("cut", jumpCut);
async function initialize() {
  try { await refresh(); } catch (_) {}
  await showMotorStatus();
}

initialize();

