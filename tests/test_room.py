import io
import json
import time
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient
from PIL import Image
import main


def score(fmt="PNG"):
    f = io.BytesIO()
    Image.new("RGB", (400, 500), "white").save(f, fmt)
    return f.getvalue()


def test_solo():
    origin="http://"+main.DESK
    with TestClient(main.make_app(),base_url=origin) as desk:
        assert desk.get("/").status_code==200
        assert desk.get("/api/info",headers={"host":"elsewhere"}).status_code==403
        assert desk.post("/api/room",headers={"origin":"https://elsewhere"}).status_code==403
        assert desk.get("/api/session").status_code==410
        desk.headers["origin"]=origin
        song=dict(title="练习",bars=16,bpm=96,count_in=2,meter=4,names=["钢琴"])
        for fmt in ("PNG","PDF"):
            files={"0":("demo."+fmt.lower(),score(fmt))}
            assert desk.post("/api/room",data={"song":json.dumps(song)},files=files).is_success
            info=desk.get("/api/session").json()
            assert info["part"]["pages"]==1 and not info["guests"]
            assert desk.post("/api/finish").is_success
            assert desk.get("/api/session").status_code==410


def test_seats_and_clock():
    parts=[dict(id=p,name=p) for p in ("host","bass","drums")]
    room=main.Room(dict(id="test",bars=16,bpm=96,count_in=2,meter=4), parts,
                   {p["id"]:{"music":(b"{}","application/json")} for p in parts})
    room.url="https://192.168.1.2:9473"
    desk_app=main.make_app()
    desk_app.state.room=room
    origin="http://"+main.DESK
    guest_app=main.make_app(room)
    def client():
        return TestClient(guest_app,base_url=room.url,headers={"origin":room.url},client=("192.168.1.3",42100))
    with TestClient(desk_app,base_url=origin,headers={"origin":origin}) as desk, client() as guest:
        assert guest.get("/api/session").status_code==401
        assert guest.post("/api/issue",content="bass").status_code in (404,405)
        assert desk.post("/api/issue",content="host").status_code==403
        old=room.issue("bass")["code"]
        code=room.issue("bass")["code"]
        assert guest.post("/api/enter",content=old).status_code==403
        assert guest.post("/api/enter",content=code).status_code==200
        assert guest.post("/api/enter",content=code).status_code==403
        assert guest.get("/api/session").json()["guests"]==[]
        assert guest.get("/api/scores/parts/bass/music").status_code==200
        assert guest.get("/api/scores/parts/host/music").status_code==403
        expired=room.issue("drums")["code"]
        room.codes[expired]=("drums",time.monotonic()-1)
        assert guest.post("/api/enter",content=expired).status_code==403
        fresh=room.issue("drums")["code"]
        def consume(_):
            with client() as other:
                return other.post("/api/enter",content=fresh).status_code
        with ThreadPoolExecutor(2) as pool:
            assert sorted(pool.map(consume,[1,2]))==[200,403]
        route="/api/scores/test/"
        cmd=dict(bpm=96,count=2,beat=0,action="open")
        assert guest.post(route+"control",json=cmd).status_code in (404,405)
        for action in ("open","play","pause","resume","close"):
            cmd["action"]=action
            state=desk.post(route+"control",json=cmd).json()
            current=guest.get(route+"state").json()
            assert state["active"]==current["active"]==(action!="close")
            if action in ("resume","play"):
                assert current["entry"]-current["beat"]==8
            if action=="pause":
                assert not current["playing"]
        desk.post("/api/finish")
        assert guest.get("/api/session").status_code==410
