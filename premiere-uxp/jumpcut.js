const TICKS_PER_MICROSECOND = 254016n;

function silenceRanges(speech, end, frame) {
  const spans = speech.map(([start, stop]) => [
    BigInt(Math.max(0, start)) * TICKS_PER_MICROSECOND,
    BigInt(Math.max(0, stop)) * TICKS_PER_MICROSECOND
  ]).filter(([start, stop]) => start < end && stop > start)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  if (!spans.length) throw new Error("Mikrofon kanalında konuşma bulunamadı.");
  const cuts = [];
  let cursor = 0n;
  for (const [start, stop] of [...spans, [end, end]]) {
    const left = ((cursor + frame - 1n) / frame) * frame;
    const right = (start / frame) * frame;
    if (left < right) cuts.push([left, right]);
    if (stop > cursor) cursor = stop;
  }
  return cuts;
}

function indexCuts(cuts) {
  let removed = 0n;
  return cuts.map(([left, right]) => {
    const entry = { left, right, removed };
    removed += right - left;
    return entry;
  });
}

function retained(start, end, cuts) {
  let low = 0;
  let high = cuts.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (cuts[middle].right <= start) low = middle + 1;
    else high = middle;
  }
  const previous = cuts[low - 1];
  let removed = previous ? previous.removed + previous.right - previous.left : 0n;
  const parts = [];
  let cursor = start;
  for (let index = low; index < cuts.length; index++) {
    const { left, right } = cuts[index];
    if (left >= end) break;
    if (cursor < left) parts.push({ start: cursor, end: left, target: cursor - removed });
    if (right > cursor) cursor = right;
    removed += right - left;
  }
  if (cursor < end) parts.push({ start: cursor, end, target: cursor - removed });
  return parts;
}

async function readTrack(track, type) {
  const items = await track.getTrackItems(type, false);
  const records = await Promise.all(items.map(async item => ({
    item,
    start: BigInt((await item.getStartTime()).ticks),
    end: BigInt((await item.getEndTime()).ticks),
    source: BigInt((await item.getInPoint()).ticks),
    out: BigInt((await item.getOutPoint()).ticks)
  })));
  return records.sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
}

async function tracksOf(ppro, sequence) {
  const tracks = [];
  for (const kind of ["Video", "Audio"]) {
    const count = await sequence[`get${kind}TrackCount`]();
    for (let index = 0; index < count; index++) {
      const track = await sequence[`get${kind}Track`](index);
      const items = await readTrack(track, ppro.Constants.TrackItemType.CLIP);
      if ((await track.getTrackItems(ppro.Constants.TrackItemType.TRANSITION, false)).length) {
        throw new Error("Geçiş içeren sekanslar bu sürümde desteklenmiyor.");
      }
      tracks.push({ track, items });
    }
  }
  return tracks;
}

function transaction(project, label, build) {
  let success;
  project.lockedAccess(() => {
    success = project.executeTransaction(compound => build(action => {
      if (!action) throw new Error("Premiere düzenleme işlemini oluşturamadı.");
      compound.addAction(action);
    }), label);
  });
  if (!success) throw new Error(`Premiere işlemi uygulayamadı (${label}).`);
}

function matches(record, start, end, source, out) {
  return record && record.start === start && record.end === end &&
    record.source === source && record.out === out;
}

async function applyJumpCut(ppro, project, sequence, speech, status) {
  const frame = BigInt(await sequence.getTimebase());
  const end = BigInt((await sequence.getEndTime()).ticks);
  const cuts = indexCuts(silenceRanges(speech, end, frame));
  if (!cuts.length) return 0;
  const clipType = ppro.Constants.TrackItemType.CLIP;
  if (await sequence.getCaptionTrackCount()) {
    throw new Error("Sekansta Premiere altyazı kanalı var. Jump Cut bu kanalı taşıyamıyor.");
  }
  const original = await tracksOf(ppro, sequence);
  for (const { items } of original) {
    for (const [index, clip] of items.entries()) {
      const speed = await clip.item.getSpeed();
      if (clip.start < 0n || clip.start >= clip.end || (index && items[index - 1].end > clip.start) ||
          ![1, 100].includes(speed) || await clip.item.isSpeedReversed() ||
          clip.out - clip.source !== clip.end - clip.start) {
        throw new Error("Jump Cut, üst üste binmeyen ve normal hızdaki düz klipleri destekliyor.");
      }
    }
  }

  const existing = new Set((await project.getSequences()).map(item => String(item.guid)));
  transaction(project, "Jump Cut sekans kopyası", add => add(sequence.createCloneAction()));
  const copies = (await project.getSequences()).filter(item => !existing.has(String(item.guid)));
  if (copies.length !== 1) throw new Error("Premiere sekans kopyasını tanımlayamadı.");
  const [copy] = copies;
  const tick = value => ppro.TickTime.createWithTicks(String(value));
  try {
    const editor = ppro.SequenceEditor.getEditor(copy);
    const tracks = await tracksOf(ppro, copy);
    if (tracks.length !== original.length) throw new Error("Sekans kopyasının kanalları eşleşmedi.");
    let total = 0;
    for (const [index, { items }] of tracks.entries()) {
      const source = original[index].items;
      if (items.length !== source.length || items.some((item, i) =>
        !matches(item, source[i].start, source[i].end, source[i].source, source[i].out))) {
        throw new Error("Sekans kopyasının klipleri eşleşmedi.");
      }
      total += items.length;
    }
    if (!total) throw new Error("Sekans kopyasında klip bulunamadı.");

    // Stage each retained piece beyond the existing edit so cloning cannot overwrite it.
    let stage = ((end + frame - 1n) / frame + 1n) * frame;
    const pieces = [];
    const piecesByTrack = new Map();
    status("Klip parçaları hazırlanıyor…");
    transaction(project, "Jump Cut parçalarını kopyala", add => {
      for (const { track, items } of tracks) {
        const trackPieces = [];
        piecesByTrack.set(track, trackPieces);
        for (const clip of items) {
          for (const part of retained(clip.start, clip.end, cuts)) {
            const start = stage + clip.start % frame;
            const offset = start - clip.start;
            const piece = { track, clip, part, start, offset };
            trackPieces.push(piece);
            pieces.push(piece);
            add(editor.createCloneTrackItemAction(clip.item, tick(offset), 0, 0, false, false));
            stage += ((clip.end - clip.start + frame - 1n) / frame + 2n) * frame;
          }
        }
      }
    });

    const staged = new Map();
    for (const { track, items } of tracks) {
      const records = await readTrack(track, clipType);
      if (records.length !== items.length + piecesByTrack.get(track).length) {
        throw new Error("Premiere farklı sayıda klip kopyaladı.");
      }
      staged.set(track, new Map(records.map(record => [record.start, record])));
    }
    for (const piece of pieces) {
      const { track, clip, start, offset } = piece;
      const clone = staged.get(track).get(start);
      if (!matches(clone, start, clip.end + offset, clip.source, clip.out)) {
        throw new Error("Kopya klibin zamanlaması eşleşmedi.");
      }
      piece.item = clone.item;
    }

    status("Sessizlik aralıkları tüm kanallardan çıkarılıyor…");
    const trimmed = pieces.filter(({ part, clip }) =>
      part.start !== clip.start || part.end !== clip.end);
    if (trimmed.length) {
      transaction(project, "Jump Cut parçalarını kırp", add => {
        for (const { item, part, clip, offset } of trimmed) {
          if (part.start !== clip.start) add(item.createSetStartAction(tick(part.start + offset)));
          if (part.end !== clip.end) add(item.createSetEndAction(tick(part.end + offset)));
        }
      });
    }

    ppro.TrackItemSelection.createEmptySelection(selection => {
      for (const { items } of tracks) for (const { item } of items) selection.addItem(item);
      transaction(project, "Jump Cut kaynak parçalarını kaldır", add =>
        add(editor.createRemoveItemsAction(selection, false, ppro.Constants.MediaType.ANY, false)));
    });

    status("Ses ve görüntü kanallarındaki boşluklar kapatılıyor…");
    transaction(project, "Jump Cut boşluklarını kapat", add => {
      for (const { item, part, offset } of pieces) {
        add(item.createMoveAction(tick(part.target - part.start - offset)));
      }
    });

    status("Kesim sonrası klip zamanları doğrulanıyor…", true);
    for (const { track } of tracks) {
      const actual = await readTrack(track, clipType);
      const expected = piecesByTrack.get(track);
      if (actual.length !== expected.length || expected.some(({ part, clip }, i) =>
        !matches(actual[i], part.target, part.target + part.end - part.start,
          clip.source + part.start - clip.start, clip.source + part.end - clip.start))) {
        throw new Error("Premiere kesim sonrası klip zamanlarını doğrulayamadı.");
      }
    }
    if (!await project.openSequence(copy)) throw new Error("Jump Cut sekans kopyası açılamadı.");
    return cuts.length;
  } catch (error) {
    let removed = false;
    try { removed = await project.deleteSequence(copy); } catch (_) {}
    throw new Error(removed ? error.message : `${error.message} Yarım kalan sekans kopyası silinemedi.`);
  }
}

module.exports = { applyJumpCut, silenceRanges, indexCuts, retained };
