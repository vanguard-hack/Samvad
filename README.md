# ISL Sign Avatar

A Three.js signing avatar for **Indian Sign Language (ISL)** that performs signs the same way the ISL
repositories do. It reads their **HamNoSys / SiGML** sign dictionary and synthesises the motion
itself: handshape, palm orientation, body location, contact and movement. On top of that are React 19
components and a FastAPI backend for English → ISL gloss.

![Demo](docs/images/demo.png)

**Two avatars, one toggle:** Robot (default) or a **middle-aged doctor in a white coat** (Microsoft Rocketbox, MIT licence) with facial expressions: blinking, and raised or furrowed brows for questions. See [docs/AVATARS.md](docs/AVATARS.md).

## Why this dictionary

Of the ISL projects reviewed, `shoebham/text_to_isl`, `sahilkhoslaa/AudioToSignLanguageConverter` and
`human-divanshu/Text-to-Sign-Language` share the most complete ISL interpretation available as open
data: **848 signs written in HamNoSys** (816 are usable). Because the signs are written in a linguistic
notation rather than baked into an animation, any avatar can perform them. These repos needed UEA's
CWASA player, which no longer works in current Chrome. This project replaces it with an open Three.js
interpreter.

Sign-Kit (only 4 signs) and sign.mt (cloud-only text→pose service, non-commercial licence, ISL coverage
unclear) were not suitable foundations.

## What's inside

| Package | What it does |
|---|---|
| `packages/sigml-core` | Dependency-free TypeScript. SiGML parser → typed sign model → **planner** (timing, symmetry, repetition, targets) + English → ISL gloss rules. Runs in browser, worker and Node. |
| `packages/avatar-three` | Three.js engine. Rig adapter (any Mixamo-style humanoid), handshape library, HamNoSys hand frame, body-site map fitted to the mesh by raycasting, contact points, two-bone arm IK, thumb contact CCD, co-articulation between signs, camera framing. |
| `packages/react` | `<SignAvatarView/>` (React 19, ref-as-prop, StrictMode-safe) and the `useIslTranslator()` hook. |
| `apps/demo` | Vite + React 19 app: text → gloss chips → avatar, with live highlighting, speed and camera controls. Responsive and accessible. |
| `backend` | FastAPI: `POST /v1/translate`, `GET /v1/signs/{gloss}`, `POST /v1/signs/batch`, `GET /v1/lexicon`. Rule engine with an optional LLM provider (validated, falls back to the rules). |
| `data/lexicon` | 816 signs in gestural SiGML (converted once from the repos' HamNoSys files). |
| `tools/` | H-SiGML → gestural converter, QA tools (CWASA side-by-side, handshape grid, full-dictionary stress test, demo end-to-end test). |

Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · API: [docs/API.md](docs/API.md) · QA and calibration: [docs/QA.md](docs/QA.md)

## Quick start

**No install:** double-click `ISL-Signer-offline.html` (one self-contained file, works offline). Rebuild it with `python tools/build-offline.py ISL-Signer-offline.html`.

**Development:**

```bash
npm install
npm run dev                      # demo at http://localhost:5173; runs fully in the browser
```

With the backend (optional; needed for the LLM gloss provider or a central dictionary):

```bash
cd backend && python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt && pytest          # 32 tests
uvicorn app.main:app --reload                          # http://localhost:8000/docs
# then: VITE_API_BASE=http://localhost:8000 npm run dev
```

Docker: `docker compose up --build`, which starts the API on port 8000.

## Use in your React app

```tsx
import { useMemo, useRef } from "react";
import { SignAvatarView, staticLexicon, useIslTranslator, type SignAvatarHandle } from "@isl/react";

export function Signer({ words }: { words: string[] /* lexicon/index.json */ }) {
  const avatar = useRef<SignAvatarHandle>(null);
  const lexicon = useMemo(() => staticLexicon("/lexicon"), []);
  const { translate } = useIslTranslator({ dictionary: words }); // or { apiBase: "https://api..." }

  async function sign(text: string) {
    const t = await translate(text); // "What is your name?" -> YOUR NAME WHAT
    await avatar.current?.playGlosses(t.tokens.map((x) => x.gloss), { question: t.questionType });
  }
  return <SignAvatarView ref={avatar} modelUrl="/models/ybot.glb" lexicon={lexicon}
                         onSign={(gloss, i) => console.log("now signing", i, gloss)} />;
}
```

Without React, use `SignAvatar.create({ container, modelUrl })` and `avatar.play(signs)` from `@isl/avatar-three`.

## Measured results

These were measured in this repo's test environment (headless Chrome 158, software WebGL).

- **Notation coverage:** every element and attribute used by the dictionary is interpreted (0 unsupported, 831 signs).
- **Correctness checks:** 816/816 signs solve with no errors or NaN poses. The IK hits its target exactly unless the target is out of arm's reach (see limitations).
- **Speed:** the full pose solve takes **0.1 ms per frame** (p95 0.4 ms). The avatar loads in about 1.5 s.
- **Timing:** median planned sign length 0.84 s (CWASA: 0.90 s).
- **Visual parity with CWASA:** checked on 16 handshapes and 14 signs side by side ([docs/QA.md](docs/QA.md)).
- **Tests:** core 9/9 (TypeScript), backend 26/26 services (API route tests need FastAPI installed). The TypeScript and Python gloss engines give identical output.

## Known limitations

- **Facial grammar is partial.** The Doctor shows blinking and ISL question brows. The mouthings written in 82 signs are not animated yet, although the visemes are already in `doctor.glb`. The Robot has no face.
- **Reach limits.** 57 signs (7%) aim beyond arm's reach at some frame by more than 10 cm, for example big forward movements from a hand held far out. The arm then extends fully toward the target.
- **Calibration.** Distances, timings and thumb poses were tuned against CWASA visually. Some face and shoulder signs ("eat", "please") sit higher than CWASA's.
- **Dictionary quality.** The signs were transcribed by project contributors and **were not validated by Deaf ISL signers**. The letter P is broken, and common words (NOT, HERE, SCHOOL…) are missing and get fingerspelled. Review the signs with the ISLRTC dictionary and Deaf signers before production use.
- **Licences: check before shipping.** The dictionary comes from `human-divanshu/Text-to-Sign-Language` (no licence file) via `shoebham/text_to_isl` (GPL-2.0). The conversion used UEA's `h2s.xsl`. The Y Bot model is a Mixamo character (Adobe terms) taken from Sign-Kit. The Doctor is Microsoft Rocketbox (MIT). CWASA itself is not included.
