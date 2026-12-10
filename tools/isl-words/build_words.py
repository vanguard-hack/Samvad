"""
Turns tracked INCLUDE videos (see extract_landmarks.py) into word signs for the avatar: for each
kept frame, which way each upper arm and forearm points (so the avatar's arm, whatever its
proportions, bends as the signer's did), which way the hand's fingers point and its palm faces, how
bent each finger joint is, and where the thumb points. The avatar's solver (builder.ts) turns these
into joint angles for its own body.

    D:/samvad-isl/venv/Scripts/python.exe tools/isl-words/build_words.py <landmarks folder> <out.json> [word=video ...]

<landmarks folder>/<word>/<video>.json as extract_landmarks.py writes them. By default the first
video of each word is used; "87. Doctor=MVI_1234" picks another. Writes { word: BuiltSign }.

Directions are the signer's, as in builder.ts: x to their left, y up, z toward the viewer.
"""

import json
import math
import sys
from pathlib import Path

# MediaPipe pose landmarks.
L_SHOULDER, R_SHOULDER, L_ELBOW, R_ELBOW, L_WRIST, R_WRIST, L_HIP, R_HIP = 11, 12, 13, 14, 15, 16, 23, 24
# MediaPipe hand landmarks: wrist, then four per digit from the base.
WRIST, THUMB = 0, [1, 2, 3, 4]
FINGERS = {"Index": [5, 6, 7, 8], "Middle": [9, 10, 11, 12], "Ring": [13, 14, 15, 16], "Pinky": [17, 18, 19, 20]}

# Key poses per second kept for the avatar (it eases between them).
POSES_PER_SECOND = 8
# How far each finger joint can bend (knuckle, middle, last; radians): tracking a fast, blurred
# hand can read impossible angles, which are capped here. Matches a closed fist in builder.ts.
JOINT_MAX = [1.55, 1.75, 1.2]
# A hand counts as signing when its wrist is this far (in shoulder widths) above the hips.
ACTIVE_ABOVE_HIPS = 0.35


def sub(a, b):
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]


def add(a, b):
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]


def scale(a, k):
    return [a[0] * k, a[1] * k, a[2] * k]


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def norm(a):
    n = math.sqrt(dot(a, a)) or 1.0
    return [a[0] / n, a[1] / n, a[2] / n]


def angle(a, b):
    return math.acos(max(-1.0, min(1.0, dot(norm(a), norm(b)))))


def r(v, places=3):
    return [round(x, places) for x in v]


def pose_point(frame, i):
    """A pose landmark in the signer's directions (MediaPipe: x right in the image, y down, z away)."""
    x, y, z, _ = frame["pose"][i]
    return [x, -y, -z]


def image_point(frame, i, width, height):
    """A pose landmark as the camera sees it, in pixels, in the signer's directions (x to their left, y up)."""
    x, y = frame["poseImage"][i]
    return [x * width, -y * height]


def hand_points(frame, side, width, height):
    """A hand's landmarks in the signer's directions, with the image's aspect undone."""
    pts = frame[side]
    if pts is None:
        return None
    return [[x * width, -y * height, -z * width] for x, y, z in pts]


def relaxed_hand(side, upper, fore):
    """A hand the tracker never saw in this stretch: relaxed, in line with the forearm, palm in."""
    s = 1 if side == "left" else -1
    palm = norm(sub([-s, 0, 0], scale(fore, dot([-s, 0, 0], fore))))
    if dot(palm, palm) < 0.5:
        palm = [0, 0, -1]
    return {
        "fingers": r(fore),
        "palm": r(palm),
        "bend": {},
        "joints": {f: [0.25, 0.35, 0.2] for f in FINGERS},
        "thumb": {"along": 0.6, "palm": 0.3, "side": 0.5},
        "place": "wrist",
        "at": {"arm": {"upper": r(upper), "fore": r(fore)}},
    }


def hand_spec(pts, side, upper, fore):
    if pts is None:
        return relaxed_hand(side, upper, fore)
    s = 1 if side == "left" else -1
    w = pts[WRIST]
    fingers = norm(sub(pts[9], w))
    a, b = sub(pts[5], w), sub(pts[17], w)
    # Index-knuckle × little-knuckle points out of a right hand's palm; a left hand is the mirror.
    palm = norm(cross(a, b) if side == "right" else cross(b, a))
    palm = norm(sub(palm, scale(fingers, dot(palm, fingers))))
    # The thumb side, as builder.ts has it: palm × fingers for the left hand, fingers × palm for the right.
    thumb_side = norm(cross(palm, fingers) if s == 1 else cross(fingers, palm))

    joints = {}
    for name, (mcp, pip, dip, tip) in FINGERS.items():
        knuckle = sub(pts[mcp], w)
        segs = [sub(pts[pip], pts[mcp]), sub(pts[dip], pts[pip]), sub(pts[tip], pts[dip])]
        bends = [angle(knuckle, segs[0]), angle(segs[0], segs[1]), angle(segs[1], segs[2])]
        joints[name] = r([min(b, cap) for b, cap in zip(bends, JOINT_MAX)], 2)
    t = norm(sub(pts[THUMB[3]], pts[THUMB[0]]))
    thumb = {"along": round(dot(t, fingers), 2), "palm": round(dot(t, palm), 2), "side": round(dot(t, thumb_side), 2)}
    return {
        "fingers": r(fingers),
        "palm": r(palm),
        "bend": {},
        "joints": joints,
        "thumb": thumb,
        "place": "wrist",
        "at": {"arm": {"upper": r(upper), "fore": r(fore)}},
    }


def smooth(values, k=1):
    """A moving average over 2k+1 frames, for lists of numbers."""
    out = []
    for i in range(len(values)):
        win = values[max(0, i - k) : i + k + 1]
        out.append([sum(v[j] for v in win) / len(win) for j in range(len(values[i]))])
    return out


def build(data):
    width, height, fps = data["width"], data["height"], data["fps"]
    # Each kept frame remembers its place in the video, for checking poses against it.
    frames = [dict(f, index=i) for i, f in enumerate(data["frames"]) if f["pose"]]
    if not frames:
        return None

    # Per frame, each arm's bones as the camera sees them (in shoulder widths: across and up), plus
    # whether each bone leans toward or away from the camera by MediaPipe's 3D estimate. Its depths
    # themselves are not used: one camera pushes raised arms forward and down.
    per = []
    for f in frames:
        if not f["poseImage"]:
            continue
        ils, irs = image_point(f, L_SHOULDER, width, height), image_point(f, R_SHOULDER, width, height)
        width_px = math.dist(ils, irs) or 1.0
        hips_y = (image_point(f, L_HIP, width, height)[1] + image_point(f, R_HIP, width, height)[1]) / 2

        def bone(a, b):
            pa, pb = image_point(f, a, width, height), image_point(f, b, width, height)
            toward = pose_point(f, b)[2] - pose_point(f, a)[2]
            return [(pb[0] - pa[0]) / width_px, (pb[1] - pa[1]) / width_px, toward]

        entry = {"index": f["index"]}
        for side, sh, el, wr in (("left", L_SHOULDER, L_ELBOW, L_WRIST), ("right", R_SHOULDER, R_ELBOW, R_WRIST)):
            entry[side] = {
                "upper": bone(sh, el),
                "fore": bone(el, wr),
                "active": (image_point(f, wr, width, height)[1] - hips_y) / width_px > ACTIVE_ABOVE_HIPS,
                "hand": hand_points(f, side, width, height),
            }
        per.append(entry)

    # Each bone's true length is about the longest it looks in the clip (when it lies flat to the
    # camera); when it looks shorter, the rest of its length points toward or away from the camera.
    for side in ("left", "right"):
        for b in ("upper", "fore"):
            full = max([math.hypot(e[side][b][0], e[side][b][1]) for e in per] + [0.5])
            for e in per:
                x, y, toward = e[side][b]
                depth = math.sqrt(max(0.0, full * full - x * x - y * y))
                # Unsure which way (MediaPipe barely sees a lean): arms are in front of the body.
                e[side][b] = norm([x, y, depth if toward >= -0.02 else -depth])

    # The signing itself: from the first frame a hand is raised to the last.
    active = [i for i, e in enumerate(per) if e["left"]["active"] or e["right"]["active"]]
    if not active:
        return None
    per = per[active[0] : active[-1] + 1]

    # Smooth the arms' paths.
    for side in ("left", "right"):
        for key in ("upper", "fore"):
            for e, v in zip(per, smooth([e[side][key] for e in per])):
                e[side][key] = v
        # A hand the tracker lost keeps its last seen shape (or, before it's first seen, its first).
        seen_first = next((e[side]["hand"] for e in per if e[side]["hand"] is not None), None)
        last = seen_first
        for e in per:
            if e[side]["hand"] is None:
                e[side]["hand"] = last
            last = e[side]["hand"]
        # Hand landmarks jitter more than the body's: average each point over neighbouring frames.
        seen = [i for i, e in enumerate(per) if e[side]["hand"] is not None]
        if seen:
            flat = smooth([sum(per[i][side]["hand"], []) for i in seen])
            for i, v in zip(seen, flat):
                per[i][side]["hand"] = [v[j : j + 3] for j in range(0, len(v), 3)]

    step = max(1, round(fps / POSES_PER_SECOND))
    built, source_frames = [], []
    for e in per[::step] + ([per[-1]] if (len(per) - 1) % step else []):
        source_frames.append(e["index"])
        frame = {}
        for side in ("left", "right"):
            # The arm goes where it was even when the fingers weren't seen (they're then relaxed).
            if e[side]["active"]:
                frame[side] = hand_spec(e[side]["hand"], side, norm(e[side]["upper"]), norm(e[side]["fore"]))
        built.append(frame)
    return {"built": built, "frameMs": round(1000 * step / fps), "sourceFrames": source_frames}


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(2)
    root, out = Path(sys.argv[1]), Path(sys.argv[2])
    picks = dict(a.split("=", 1) for a in sys.argv[3:])
    signs = {}
    for folder in sorted(p for p in root.iterdir() if p.is_dir()):
        videos = sorted(folder.glob("*.json"))
        if folder.name in picks:
            videos = [v for v in videos if v.stem == picks[folder.name]] or videos
        if not videos:
            continue
        sign = build(json.loads(videos[0].read_text()))
        # "87. Doctor" -> "DOCTOR"; the sign list looks words up in capitals.
        word = folder.name.split(". ", 1)[-1].strip().upper()
        if sign:
            sign["source"] = f"INCLUDE {folder.name}/{videos[0].name}"
            signs[word] = sign
            print(f"{word}: {len(sign['built'])} poses, {sign['frameMs']} ms each, from {videos[0].name}")
        else:
            print(f"{word}: no signing found in {videos[0].name}")
    # Compact: the app bundles this file. One word per line keeps diffs readable.
    out.write_text("{\n" + ",\n".join(f"{json.dumps(w)}:{json.dumps(sg, separators=(',', ':'))}" for w, sg in signs.items()) + "\n}\n")


if __name__ == "__main__":
    main()
