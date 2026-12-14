"""同步排练. A loopback-only desk and a separate, opt-in LAN reader."""
from collections import defaultdict
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from ipaddress import ip_address, ip_network
from pathlib import Path
import json
import os
import secrets
import socket
import tempfile
import threading
import time
import webbrowser

import psutil
import uvicorn
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError
from starlette.concurrency import run_in_threadpool

from conductor import Conductor
from score_render import BizError, render

WEB = Path(__file__).resolve().parent / "docs"
DESK = "127.0.0.1:8765"
PRIVATE = [ip_network(s) for s in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")]


def networks():
    return {row.address: label for label, rows in psutil.net_if_addrs().items()
            for row in rows if row.family == socket.AF_INET
            and any(ip_address(row.address) in net for net in PRIVATE)}


def tls(folder, ip):
    key = ec.generate_private_key(ec.SECP256R1())
    now = datetime.now(timezone.utc)
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, ip)])
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now-timedelta(minutes=5)).not_valid_after(now+timedelta(days=1))
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ip_address(ip))]), False)
            .sign(key, hashes.SHA256()))
    (folder/"lan.crt").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    (folder/"lan.key").write_bytes(key.private_bytes(serialization.Encoding.PEM,
                                  serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    return cert.fingerprint(hashes.SHA256()).hex()


class Song(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    bpm: int = Field(ge=30, le=240)
    meter: int = Field(ge=1, le=16)
    bars: int = Field(ge=1, le=3000)
    count_in: int = Field(ge=1, le=16)
    names: list[str] = Field(min_length=1, max_length=16)
    ip: str = ""


class Command(BaseModel):
    action: str
    bpm: int
    count: int
    beat: float = Field(ge=0, le=48000)
    revision: int | None = None


def prepare(song, groups):
    # Only the desktop imports files. Never expose the input directory or originals.
    data = song.model_dump(exclude={"names","ip"})
    data["id"] = secrets.token_hex(12)
    parts, files = [], {}
    size = 0
    for name, group in zip(song.names, groups):
        if not name.strip() or len(name)>40 or not group:
            raise BizError("请为每个声部填写名称并选择乐谱")
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            music = render(group, root)
            pid = secrets.token_hex(16)
            parts.append(dict(id=pid, name=name.strip(), pages=len(music["pages"])))
            files[pid] = {"music": (json.dumps(music, allow_nan=False).encode(), "application/json")}
            for i in range(len(music["pages"])):
                page = (root/f"{i}.jpg").read_bytes()
                size += len(page)
                if size > 160*1024*1024:
                    raise BizError("渲染结果超过 160 MB，请分曲排练")
                files[pid][f"page/{i}"] = (page, "image/jpeg")
    return Room(data, parts, files)


class Room:
    def __init__(self, song, parts, files):
        self.song, self.parts, self.files = song, parts, files
        self.clock = Conductor()
        self.codes, self.tokens = {}, {}
        self.failures = defaultdict(list)
        self.until = time.monotonic()+12*3600
        self.server = None
        self.url = self.fingerprint = ""

    def start(self, ip):
        if not ip:
            return
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            self.fingerprint = tls(root, ip)
            self.url = f"https://{ip}:9473"
            config = uvicorn.Config(make_app(self), host=ip, port=9473, proxy_headers=False,
                                    loop="asyncio:SelectorEventLoop",
                                    access_log=False, ws="none", ssl_keyfile=str(root/"lan.key"),
                                    ssl_certfile=str(root/"lan.crt"), timeout_keep_alive=1, timeout_graceful_shutdown=3)
            self.server = uvicorn.Server(config)
            self.thread = threading.Thread(target=self.server.run, daemon=True)
            self.thread.start()
            for _ in range(100):
                if self.server.started:
                    return
                if not self.thread.is_alive():
                    break
                time.sleep(.05)
            self.stop()
            raise BizError("局域网启动失败，请检查网卡地址和 9473 端口")

    def stop(self):
        self.until = 0
        if self.server:
            self.server.should_exit = True
            self.thread.join(timeout=5)
        self.tokens.clear()
        self.codes.clear()

    def issue(self, pid):
        if not self.url or not any(p["id"] == pid for p in self.parts[1:]):
            raise HTTPException(403)
        now = time.monotonic()
        self.codes = {c:v for c,v in self.codes.items() if v[0]!=pid and v[1]>now}
        code = f"{secrets.randbelow(10**10):010d}"
        while code in self.codes:
            code = f"{secrets.randbelow(10**10):010d}"
        self.codes[code] = (pid, now+120)
        return dict(code=code, url=self.url, fingerprint=self.fingerprint)

    def enter(self, code, addr):
        # No await between validation and consumption on the single guest event loop.
        now = time.monotonic()
        recent = [t for t in self.failures[addr] if now-t<60]
        if len(recent)>=8:
            raise HTTPException(429)
        pid, expiry = self.codes.pop(code, (None,0))
        if expiry <= now:
            self.failures[addr] = recent+[now]
            raise HTTPException(403)
        token = secrets.token_urlsafe(32)
        self.tokens[token] = pid
        response = JSONResponse({"ok":True})
        response.set_cookie("seat", token, secure=True, httponly=True, samesite="strict")
        return response


def make_app(guest=None):
    host = guest is None
    origin = "http://"+DESK if host else guest.url

    @asynccontextmanager
    async def lifespan(app):
        yield
        if host and app.state.room:
            app.state.room.stop()

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.room = guest
    app.state.busy = False

    @app.middleware("http")
    async def boundary(req:Request, call_next):
        if req.headers.get("host") != origin.split("//")[1]:
            return Response(status_code=403)
        if not host and not any(ip_address(req.client.host) in n for n in PRIVATE):
            return Response(status_code=403)
        if req.method == "POST":
            if req.headers.get("origin")!=origin:
                return Response(status_code=403)
            limit = 128*1024*1024 if host and req.url.path=="/api/room" else 2048
            length = req.headers.get("content-length","")
            if not length.isdecimal() or len(length)>10 or int(length)>limit or "transfer-encoding" in req.headers:
                return Response(status_code=413)
        res = await call_next(req)
        res.headers.update({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
            "Referrer-Policy":"no-referrer","Content-Security-Policy":
            "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"})
        return res

    def active():
        room = app.state.room
        if not room or room.until <= time.monotonic():
            raise HTTPException(410)
        return room

    def seat(req, room):
        pid = room.parts[0]["id"] if host else room.tokens.get(req.cookies.get("seat"))
        if not pid:
            raise HTTPException(401)
        return pid

    @app.get("/api/info")
    async def info():
        if host:
            return dict(mode="desk", networks=networks(), exists=bool(app.state.room))
        return dict(mode="guest")

    if host:
        @app.post("/api/room")
        async def create(req:Request):
            if app.state.busy or app.state.room:
                raise HTTPException(409,"请先结束上一场排练")
            app.state.busy = True
            try:
                async with req.form(max_files=160, max_fields=2) as form:
                    song = Song.model_validate_json(form["song"])
                    if len(song.names)>1 and song.ip not in networks():
                        raise BizError("请先连接局域网并选择网卡")
                    if len(song.names)==1:
                        song.ip = ""
                    groups = [form.getlist(str(i)) for i in range(len(song.names))]
                    room = await run_in_threadpool(prepare, song, groups)
                    await run_in_threadpool(room.start, song.ip)
                    app.state.room = room
                    return {"ok":True}
            except BizError as exc:
                raise HTTPException(400,str(exc)) from exc
            except (ValidationError,KeyError) as exc:
                raise HTTPException(400,"请检查曲目、速度和小节数") from exc
            except Exception as exc:
                raise HTTPException(400,"乐谱导入失败，请检查文件或导出为 PDF 再试") from exc
            finally:
                app.state.busy = False

        @app.post("/api/finish")
        async def finish():
            if app.state.room:
                await run_in_threadpool(app.state.room.stop)
                app.state.room = None
            return {"ok":True}

        @app.post("/api/issue")
        async def issue(req:Request):
            room = active()
            pid = (await req.body()).decode("ascii", "replace")
            with room.clock.lock:
                return room.issue(pid)

        @app.post("/api/scores/{sid}/control")
        async def control(sid:str, cmd:Command):
            room = active()
            s = room.song
            if s["id"]!=sid:
                raise HTTPException(409)
            try:
                room.clock.control(sid,cmd.action,cmd.bpm,s["meter"],s["bars"],cmd.count,cmd.beat,cmd.revision)
            except ValueError as exc:
                raise HTTPException(409,str(exc)) from exc
            return room.clock.snapshot(sid,room.parts[0]["id"],True)
    else:
        @app.post("/api/enter")
        async def enter(req:Request):
            code = (await req.body()).decode("ascii", "replace")
            room = active()
            with room.clock.lock:
                return room.enter(code,req.client.host)

    @app.get("/api/session")
    async def session(req:Request):
        room = active()
        pid = seat(req,room)
        return dict(song=room.song, part=next(p for p in room.parts if p["id"]==pid),
                    guests=room.parts[1:] if host else [])

    @app.get("/api/scores/{sid}/state")
    async def state(sid:str,req:Request):
        room = active()
        if sid!=room.song["id"]:
            raise HTTPException(404)
        return room.clock.snapshot(sid,seat(req,room),host)

    @app.get("/api/scores/parts/{pid}/{path:path}")
    async def asset(pid:str,path:str,req:Request):
        room = active()
        if seat(req,room)!=pid or path not in room.files[pid]:
            raise HTTPException(403)
        body,kind = room.files[pid][path]
        return Response(body,media_type=kind)

    app.mount("/",StaticFiles(directory=WEB,html=True))
    return app


if __name__ == "__main__":
    url = "http://"+DESK
    print("同步排练  "+url, flush=True)
    if not os.environ.get("NO_BROWSER"):
        threading.Timer(1,webbrowser.open,args=(url,)).start()
    uvicorn.run(make_app(),host="127.0.0.1",port=8765,proxy_headers=False,access_log=False,ws="none")
