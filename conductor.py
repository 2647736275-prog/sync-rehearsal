"""Shared single-room clock, including the portable rehearsal server."""
import threading
import time


class Conductor:
    def __init__(self):
        self.lock = threading.RLock()
        self.state = {"piece": None, "revision": 0}
        self.seen = {}

    def control(self, piece, command, bpm, meter, bars, count, beat=0, revision=None):
        with self.lock:
            old = self.state
            now = time.time()
            if revision is not None and old["revision"] != revision:
                raise ValueError("排练状态已更新，请重试")
            if command not in ("open", "close") and piece != old["piece"]:
                raise ValueError("请先开始主持")
            if command in ("close", "open"):
                self.seen.clear()
            if command == "close":
                self.state = {"piece": None, "revision": old["revision"]+1}
                return
            if not (30 <= bpm <= 240 and 1 <= meter <= 16 and 1 <= bars <= 3000
                    and 0 <= count <= 16 and 0 <= beat <= bars*meter):
                raise ValueError("速度或小节设置超出范围")
            count = max(1, count)
            entry = 0
            start = now
            playing = command in ("play", "resume")
            if command == "play":
                beat, start = -count*meter, now+1.25
            elif command == "resume":
                entry = old["beat"]
                beat, start = entry-count*meter, now+.85
                if old["playing"] or entry >= bars*meter:
                    raise ValueError("请从头开始")
            elif command == "pause":
                if not old["playing"]:
                    raise ValueError("当前已暂停")
                start = now + .45
                bpm = old["bpm"]
                beat = min(bars*meter, max(old["entry"], old["beat"]+max(0,start-old["at"])*bpm/60))
            elif command not in ("open", "seek"):
                raise ValueError("无效指令")
            self.state = dict(piece=piece, revision=old["revision"]+1, at=start, beat=beat, entry=entry,
                              playing=playing, bpm=bpm, meter=meter, bars=bars, count=count)

    def snapshot(self, piece, uid, host):
        with self.lock:
            now = time.time()
            if self.state["piece"] != piece:
                return {"now": now, "active": False}
            self.seen[uid] = now
            online = [u for u,t in self.seen.items() if t > now-3] if host else []
            return {**self.state, "now": now, "active": True, "online": online}
