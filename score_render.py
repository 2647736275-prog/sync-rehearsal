"""Render uploaded scores into inert page images. Authenticated members may import their own parts."""
import json
import math
import os
import subprocess
import tempfile
import zipfile
from pathlib import Path
from xml.etree import ElementTree

import mido
import pypdfium2 as pdfium
from PIL import Image, ImageOps

class BizError(Exception):
    """An import error suitable for display in the host browser."""


MAX_PAGES = 80
MAX_PIXELS = 32_000_000
LIMIT = 32 * 1024 * 1024


def image_page(image, target, index):
    if image.width * image.height > MAX_PIXELS or index >= MAX_PAGES:
        raise ValueError("page limit")
    image.thumbnail((1800, 3200))
    rgb = Image.new("RGB", image.size, "white")
    rgba = image.convert("RGBA")
    rgb.paste(rgba, mask=rgba.getchannel("A"))
    rgb.save(target / f"{index}.jpg", quality=93, subsampling=0)
    return list(rgb.size)


def pdf_pages(source, target):
    sizes, widths = [], []
    with pdfium.PdfDocument(source) as doc:
        if not 1 <= len(doc) <= MAX_PAGES:
            raise ValueError("page count")
        for i in range(len(doc)):
            page = doc[i]
            w, h = page.get_size()
            if min(w, h) < 10 or max(w, h) > 10000:
                raise ValueError("page size")
            widths.append(w)
            bitmap = page.render(scale=min(1800/w, 3200/h))
            sizes.append(image_page(bitmap.to_pil(), target, i))
            bitmap.close()
            page.close()
    return sizes, widths


def score_timing(folder, sizes, widths):
    # MIDI supplies the tempo map. MuseScore offsets are in 1/14400 inch.
    midi = mido.MidiFile(folder / "part.mid", clip=True)
    tempo, seconds, beat = 500000, 0., 0.
    changes = [(0., 0., tempo)]
    notes, active = [], {}
    for msg in midi.merged_track:
        beat += msg.time / midi.ticks_per_beat
        seconds += mido.tick2second(msg.time, midi.ticks_per_beat, tempo)
        if msg.type == "set_tempo":
            tempo = msg.tempo
            changes.append((seconds, beat, tempo))
        if msg.type in ("note_on", "note_off"):
            key = (msg.channel, msg.note)
            if key in active:
                start, vol = active.pop(key)
                notes.append([round(start, 4), msg.note, round(beat-start, 4), vol])
            if msg.type == "note_on" and msg.velocity:
                active[key] = beat, msg.velocity
        if len(notes) > 60000:
            raise ValueError("too many events")
    def events(ext):
        tree = ElementTree.parse(folder / ("part." + ext))
        positions = {el.get("id"): el.attrib for el in tree.findall("./elements/element")}
        points, change = [], 0
        for ev in tree.findall("./events/event"):
            t = float(ev.get("position")) / 1000
            while change+1 < len(changes) and changes[change+1][0] <= t:
                change += 1
            start, b, us = changes[change]
            loc = positions[ev.get("elid")]
            p = int(loc["page"])
            if not 0 <= p < len(sizes):
                raise ValueError("page index")
            scale = 200 * widths[p]
            x = (float(loc["x"]) + float(loc["sx"])/2)/scale
            y = (float(loc["y"]) + float(loc["sy"])/2)/scale*sizes[p][0]/sizes[p][1]
            points.append([round(b+(t-start)*1e6/us, 4), p, round(x,5), round(y,5)])
        return points
    marks = events("spos") or events("mpos")
    if not marks or not math.isfinite(beat):
        raise ValueError("no score positions")
    return {"points": marks, "notes": sorted(notes), "beats": max(1, math.ceil(beat-0.01))}


def musescore(src, target):
    if src.suffix == ".mscz":
        with zipfile.ZipFile(src) as z:
            infos = z.infolist()
            if len(infos) > 1000 or sum(i.file_size for i in infos) > 100*1024*1024:
                raise ValueError("archive size")
            if not any(i.filename.endswith(".mscx") for i in infos):
                raise ValueError("missing score")
            for i in infos:
                name = i.filename.replace("\\", "/")
                if name.startswith("/") or ":" in name or ".." in name.split("/"):
                    raise ValueError("archive path")
    elif b"<museScore" not in src.read_bytes()[:4096]:
        raise ValueError("invalid xml")
    binary = Path(os.getenv("MUSESCORE_BIN", r"C:\Program Files\MuseScore 4\bin\MuseScore4.exe"))
    if not binary.is_file():
        raise BizError("转换器暂不可用，可先导入 PDF。")
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        jobs = [{"in":src.as_posix(), "out":(folder / ("part."+fmt)).as_posix()}
                for fmt in ("pdf","mid","spos","mpos")]
        spec = folder / "jobs.json"
        spec.write_text(json.dumps(jobs), encoding="utf8")
        env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "TEMP", "TMP") if k in os.environ}
        env.update(HOME=temp, XDG_CONFIG_HOME=temp, XDG_CACHE_HOME=temp, XDG_DATA_HOME=temp,
                   APPDATA=temp, LOCALAPPDATA=temp, LANG="C.UTF-8")
        cmd = [str(binary), "-j", str(spec)]
        if os.name != "nt":
            cmd.extend(["-platform", "offscreen"])
        proc = subprocess.Popen(cmd, cwd=temp, env=env, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, start_new_session=os.name != "nt")
        try:
            proc.wait(timeout=90)
        except subprocess.TimeoutExpired:
            if os.name != "nt":
                os.killpg(proc.pid, 9)
            else:
                proc.kill()
            proc.wait()
            raise
        sizes, widths = pdf_pages(folder / "part.pdf", target)
        return {"pages": sizes, **score_timing(folder, sizes, widths)}


def render(files, target):
    pages, total = [], 0
    if not 1 <= len(files) <= MAX_PAGES:
        raise BizError("每次选择一份乐谱或最多 80 张图片。")
    for i, item in enumerate(files):
        ext = Path(item.filename or "").suffix.lower()
        if ext not in (".mscz", ".mscx", ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tiff", ".tif"):
            raise BizError("请选择 MuseScore、PDF 或常见图片文件。")
        src = target / ("source"+str(i)+ext)
        with src.open("wb") as output:
            while chunk := item.file.read(1024*1024):
                total += len(chunk)
                if total > LIMIT:
                    raise BizError("每份分谱的文件合计不能超过 32 MB。")
                output.write(chunk)
        try:
            if ext in (".mscz", ".mscx", ".pdf"):
                if len(files) != 1:
                    raise BizError("每份分谱只支持一个 PDF 或 MuseScore 文件。")
                if ext == ".pdf":
                    return {"pages": pdf_pages(src, target)[0]}
                return musescore(src.resolve(), target)
            with Image.open(src, formats=["JPEG", "PNG", "WEBP", "BMP", "TIFF"]) as im:
                if im.width*im.height > MAX_PIXELS:
                    raise ValueError("too large")
                pages.append(image_page(ImageOps.exif_transpose(im), target, i))
        finally:
            src.unlink(missing_ok=True)
    return {"pages": pages}
