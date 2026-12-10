"""
Tracks the signer in INCLUDE videos (AI4Bharat, CC BY 4.0) with MediaPipe Holistic and saves,
frame by frame, the body and hand landmarks the avatar's signs are built from.

    D:/samvad-isl/venv/Scripts/python.exe tools/isl-words/extract_landmarks.py <video or folder> <out folder>

For each video it writes <out>/<word>/<video name>.json:
    { "fps", "width", "height",
      "frames": [ { "pose": [[x, y, z, visibility] * 33] | null,      # world metres, hip-centred
                    "poseImage": [[x, y] * 33] | null,                # image, 0..1
                    "left": [[x, y, z] * 21] | null,                  # the signer's left hand, image 0..1
                    "right": [[x, y, z] * 21] | null } ] }            # (z: depth relative to the wrist)

MediaPipe's coordinates: image x to the right, y down; z smaller toward the camera. "left" and
"right" are the signer's own hands (Holistic assigns them from the body, not from the image).
Runs on the CPU; the large files stay wherever the caller points (D: here).
"""

import json
import sys
from pathlib import Path

import cv2
import mediapipe as mp

VIDEO_TYPES = {".mov", ".mp4", ".avi", ".mkv", ".m4v"}
# Frames are scaled down to this width before tracking: plenty for MediaPipe, much faster.
TRACK_WIDTH = 960


def landmarks(lms, with_visibility=False):
    if lms is None:
        return None
    if with_visibility:
        return [[round(p.x, 5), round(p.y, 5), round(p.z, 5), round(p.visibility, 3)] for p in lms.landmark]
    return [[round(p.x, 5), round(p.y, 5), round(p.z, 5)] for p in lms.landmark]


def track(video: Path, holistic) -> dict:
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise RuntimeError(f"can't open {video}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    frames = []
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        h, w = frame.shape[:2]
        if w > TRACK_WIDTH:
            frame = cv2.resize(frame, (TRACK_WIDTH, round(h * TRACK_WIDTH / w)), interpolation=cv2.INTER_AREA)
        result = holistic.process(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
        frames.append(
            {
                "pose": landmarks(result.pose_world_landmarks, with_visibility=True),
                "poseImage": None
                if result.pose_landmarks is None
                else [[round(p.x, 5), round(p.y, 5)] for p in result.pose_landmarks.landmark],
                "left": landmarks(result.left_hand_landmarks),
                "right": landmarks(result.right_hand_landmarks),
            }
        )
    cap.release()
    return {"fps": fps, "width": width, "height": height, "frames": frames}


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    source, out = Path(sys.argv[1]), Path(sys.argv[2])
    videos = [source] if source.is_file() else sorted(p for p in source.rglob("*") if p.suffix.lower() in VIDEO_TYPES)
    with mp.solutions.holistic.Holistic(
        static_image_mode=False, model_complexity=2, smooth_landmarks=True, refine_face_landmarks=False
    ) as holistic:
        for video in videos:
            # INCLUDE keeps each word's videos in a folder named after it, e.g. "87. Doctor".
            word = video.parent.name
            target = out / word / (video.stem + ".json")
            if target.exists():
                print(f"skip {word}/{video.name}")
                continue
            data = track(video, holistic)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(json.dumps(data, separators=(",", ":")))
            hands = sum(1 for f in data["frames"] if f["left"] or f["right"])
            print(f"{word}/{video.name}: {len(data['frames'])} frames, hands in {hands}")


if __name__ == "__main__":
    main()
