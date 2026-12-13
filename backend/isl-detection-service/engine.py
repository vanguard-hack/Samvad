"""Server-side recognition engine: the same logic as live_both.py, one Session per browser connection.

Frames arrive as BGR images (NOT mirrored, same as during training/capture). Modes: words, letters, digits.
"""
import json
import os
import time
from collections import deque

import cv2
import numpy as np
import torch
import torch.nn.functional as F

from isl_model import frame_to_75, load_any, load_classes, predict_with
from letters import LetterNet, features
from pairs import PairNet, crop_hand, pair_probs


def env(name, default, cast=str):
    return cast(os.environ.get(name, default))


class Cfg:
    word_model = env("WORD_MODEL", "slgcn")
    word_weights = env("WORD_WEIGHTS", "") or None
    complexity = env("COMPLEXITY", 1, int)      # MediaPipe Holistic model_complexity (0,1,2). 1 = good speed/accuracy
    # Server frame rate is lower than a local webcam (~8-15 fps), so these are in FRAMES at that lower rate:
    min_frames = env("MIN_FRAMES", 8, int)
    max_frames = env("MAX_FRAMES", 100, int)
    end_gap = env("END_GAP", 5, int)
    min_conf = env("MIN_CONF", 0.30, float)
    hold = env("HOLD", 5, int)                  # frames a letter must stay steady to be typed
    letter_conf = env("LETTER_CONF", 0.70, float)


def _clean(w):
    return w.split(".", 1)[-1].strip() if "." in w[:4] else w


class Models:
    """Loaded once at server start (shared, read-only)."""

    def __init__(self):
        torch.set_num_threads(1)
        self.wnet, self.wprep = load_any(Cfg.word_model, Cfg.word_weights)
        self.wclasses = [_clean(c) for c in load_classes("data/train_include.csv")]
        self.cls = {}                           # "letters"/"digits" -> (net, classes)
        for tag in ("letters", "digits"):
            if os.path.exists(f"data/{tag}_model.pt"):
                cl = json.load(open(f"data/{tag}_classes.json"))
                net = LetterNet(len(cl))
                net.load_state_dict(torch.load(f"data/{tag}_model.pt", map_location="cpu", weights_only=True))
                self.cls[tag] = (net.eval(), cl)
        self.pairs = {}
        if os.path.exists("data/pair_models.pt"):
            for key, sd in torch.load("data/pair_models.pt", map_location="cpu", weights_only=True).items():
                pn = PairNet(); pn.load_state_dict(sd); pn.eval()
                self.pairs[tuple(key.split("_"))] = pn
        self.modes = ["words"] + [t for t in ("letters", "digits") if t in self.cls]


class Session:
    def __init__(self, models, mode="words", mp_module=None):
        self.m = models
        self._mp = mp_module
        self._holistic = self._hands = None
        self.mode = mode if mode in models.modes else "words"
        self.text = ""
        self.last_word = ""                     # last word added to text, so "backspace" removes all of it
        self.shown, self.shown_at = [], 0.0
        self._reset()

    def _reset(self):
        self.preroll, self.clip, self.recording, self.no_hand = deque(maxlen=4), [], False, 0
        self.cand, self.cnt, self.locked, self.guess = None, 0, None, None

    def _mpm(self):
        if self._mp is None:
            import mediapipe as mp
            self._mp = mp
        return self._mp

    def set_mode(self, mode):
        if mode in self.m.modes:
            self.mode = mode
            self._reset()

    def command(self, cmd):
        if cmd == "clear":
            self.text = ""
        elif cmd == "backspace":
            word = self.last_word + " "
            whole = self.last_word and self.text.endswith(word)
            self.text = self.text[: -len(word)] if whole else self.text[:-1]
            self.last_word = ""
        elif cmd == "space":
            self.text += " "

    def state(self):
        return {"type": "state", "mode": self.mode, "modes": self.m.modes, "text": self.text}

    def close(self):
        for h in (self._holistic, self._hands):
            if h is not None:
                try:
                    h.close()
                except Exception:
                    pass

    def process(self, frame):
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        return self._words(rgb) if self.mode == "words" else self._letters(frame, rgb)

    # ---- words -----------------------------------------------------------------------------
    def _words(self, rgb):
        if self._holistic is None:
            self._holistic = self._mpm().solutions.holistic.Holistic(model_complexity=Cfg.complexity,
                                                                      static_image_mode=False)
        res = self._holistic.process(rgb)
        f75 = frame_to_75(res)
        hands = res.left_hand_landmarks is not None or res.right_hand_landmarks is not None
        if not self.recording:
            self.preroll.append(f75)
            if hands:
                self.recording, self.clip, self.no_hand = True, list(self.preroll), 0
        else:
            self.clip.append(f75)
            self.no_hand = 0 if hands else self.no_hand + 1
            if self.no_hand >= Cfg.end_gap or len(self.clip) >= Cfg.max_frames:
                body = self.clip[: len(self.clip) - self.no_hand] if self.no_hand else self.clip
                if len(body) >= Cfg.min_frames:
                    self.shown = predict_with(self.m.wnet, self.m.wprep, np.stack(body), self.m.wclasses, topk=3)
                    self.shown_at = time.time()
                    word, p = self.shown[0]
                    if p >= Cfg.min_conf:       # the sentence so far, which Samvad shows as the patient's answer
                        if self.text and not self.text.endswith(" "):
                            self.text += " "
                        self.text, self.last_word = f"{self.text}{word} ", word
                self.recording, self.clip = False, []
                self.preroll.clear()
        words = [[w, round(p, 3)] for k, (w, p) in enumerate(self.shown)
                 if time.time() - self.shown_at < 5 and (p >= Cfg.min_conf or k == 0)]
        return {"type": "result", "mode": "words", "hand": bool(hands), "recording": self.recording,
                "words": words, "text": self.text}

    # ---- letters / digits ------------------------------------------------------------------
    def _letters(self, frame, rgb):
        net, classes = self.m.cls[self.mode]
        if self._hands is None:
            self._hands = self._mpm().solutions.hands.Hands(static_image_mode=False, max_num_hands=2,
                                                            min_detection_confidence=0.5,
                                                            min_tracking_confidence=0.5)
        H, W = frame.shape[:2]
        res = self._hands.process(rgb)
        if res.multi_hand_landmarks:
            hs = [np.array([[p.x * W, p.y * H] for p in h.landmark], np.float32)
                  for h in res.multi_hand_landmarks[:2]]
            with torch.no_grad():
                probs = F.softmax(net(torch.from_numpy(features(hs))[None]), 1)[0]
            p, i = probs.max(0)
            lab, p = classes[int(i)], float(p)
            if self.mode == "letters":
                for (x, y_), pn in self.m.pairs.items():
                    if lab in (x, y_) and x in classes and y_ in classes:
                        c = crop_hand(frame, hs)
                        if c is not None:
                            pp = pair_probs(pn, c)
                            mass = float(probs[classes.index(x)] + probs[classes.index(y_)])
                            k = int(pp.argmax())
                            lab, p = (x, y_)[k], mass * float(pp[k])
                        break
            self.guess = (lab, p)
            if p >= Cfg.letter_conf and lab == self.cand:
                self.cnt += 1
            elif p >= Cfg.letter_conf:
                self.cand, self.cnt = lab, 1
            else:
                self.cand, self.cnt = None, 0
            if self.cand is not None and self.cnt >= Cfg.hold and self.cand != self.locked:
                self.text += self.cand
                self.locked = self.cand
            elif (self.cand is not None and self.cand != self.locked
                  and self.locked is not None and self.cnt >= 3):
                self.locked = None
        else:
            self.cand, self.cnt, self.locked, self.guess = None, 0, None, None
        g = [self.guess[0], round(self.guess[1], 3)] if self.guess else None
        return {"type": "result", "mode": self.mode, "hand": bool(res.multi_hand_landmarks),
                "guess": g, "text": self.text}
