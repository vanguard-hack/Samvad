# Architecture

```mermaid
flowchart LR
  T[English text] --> G[Gloss engine\nrules / LLM]
  G --> K[Sign tokens\nsign · letter · number]
  K --> L[Lexicon\nstatic files or API]
  L --> P[sigml-core\nparse → plan]
  P --> E[avatar-three\nresolve → blend → FK/IK]
  E --> R[three.js renderer]
  subgraph Browser
    P
    E
    R
  end
  subgraph Optional backend (FastAPI)
    G
    L
  end
```

## Layers and responsibilities

| Layer | Knows about | Does not know about |
|---|---|---|
| `sigml-core` | HamNoSys/SiGML semantics, timing, symmetry, gloss rules | three.js, the avatar's body |
| `avatar-three` | Skeletons, body sites, IK, rendering | React, HTTP APIs (lexicons are injected) |
| `react` | Component lifecycle, StrictMode, events | Bone maths |
| `backend` | Text → gloss, the sign dictionary | Rendering |

Each layer depends only on the one below it, so the core can be reused (for example for server-side
validation, a different renderer, or a Unity port) and the engine can run without React.

## From notation to motion

1. **Parse** (`parser.ts`). Gestural SiGML is turned into a typed `Sign`. The parser has no DOM
   dependency, so it also runs in workers and Node. Partial `handconfig`s are merged, `split_*` gives
   per-hand values, and `handconstellation` gives hand-to-hand contact.
2. **Plan** (`planner.ts`). Motions are flattened into timed steps per hand:
   - directed (with curves and zigzag), circular, wrist (swing, nod, twist, stir), fingerplay, target (posture change);
   - repetition: `fromstart` adds a return stroke, `reverse` plays the motion backwards;
   - parallel/sequential/split composition.
   
   Two-handed signs mirror the dominant hand (`lr`, `oi` and `ud` symmetry, with `outofphase` alternation).
   Otherwise the non-dominant hand is a static base that stays in step with the dominant hand.
3. **Resolve** (`engine.ts`). Each frame, the symbolic postures become targets on this body:
   - **Hand frame:** HamNoSys palm orientation is relative to the finger direction (`handFrame()`). It
     is defined for fingers pointing out and then rotates with the fingers. This matches CWASA ("hello":
     fingers up, palm `d`, so the palm faces forward).
   - **Body sites:** taken from the skeleton, then snapped to the skin by raycasting (`fitSitesToMesh`), so
     `touch` and `close` are measured from the real surface.
   - **Contact point:** for contact, the part of the hand that faces the site. For locations held away
     from the body, the hand centre. For constellations, the named hand site against the other hand's
     site, solved from the non-dominant hand's actual pose.
4. **Blend.** Transitions between signs interpolate the resolved wrist position (on a slight forward
   arc), hand rotation and finger angles. That is the co-articulation.
5. **Pose:**
   - fingers are posed in joint space (`handshapes.ts`);
   - for pinch and C shapes, a thumb CCD closes the contact;
   - the arm uses analytic two-bone IK with an elbow pole that lifts when the hand crosses the midline
     or goes above the shoulder;
   - 45% of the wrist twist goes into the forearm.
6. **Hand–hand collision** (`collision.ts`). Each hand and the end of its forearm are modelled as about
   40 spheres placed on the bones and sized from the hand's own length. After the arms are solved, the
   overlap between the two hands is measured. If they interpenetrate, the wrist targets are pushed apart
   and the arms re-solved (up to 8 iterations, about 0.1 ms):
   - a shallow overlap is pushed apart along the contact normal, so hands that should touch end up just touching;
   - a deep overlap (hands or fists crossing) is separated in depth: the hand already in front stays
     in front, the way signers cross their hands;
   - no hand is pushed beyond its arm's reach (the other hand takes the rest of the push);
   - while a sign deliberately puts one hand on the other (hand constellations, locations on the
     other hand), a small extra overlap is tolerated, because the spheres only approximate the hand surface.

   Measured over the whole dictionary (816 signs × 21 time points): 292 signs had hands overlapping
   by more than 4 mm without it, and 32 have any overlap beyond the tolerance with it (mostly brief, in
   transitions). Set `handCollision: false` in the options, or `avatar.handCollision = false`, to compare.

Planner note: when both hands are given one body location without a side or a hand constellation,
each hand goes to its own side of that location (as CWASA does), whether or not the sign has a
symmetry marker. Before this, signs such as "lorry" put both wrists on the same point.

No bone axes are hard-coded. `rig.ts` measures the bind pose (finger direction, palm normal, flexion
axes) so other humanoid rigs work by passing a `BoneMap`.

## Performance notes

- The frame loop allocates nothing. Scratch vectors are module-level, and shapes and orientations are
  cached per `HandConfig` object.
- Solve cost: about 0.1 ms per frame (median). Rendering dominates.
- One WebGL context per avatar. `dispose()` frees geometry, textures and the context, so StrictMode and
  HMR don't leak.

## Extending

| Task | Where |
|---|---|
| New or edited signs | write HamNoSys (H-SiGML), convert with `tools/convert/convert_hsigml.py`, drop the files into `data/lexicon` |
| Better ISL grammar | `GlossProvider` (backend) / `gloss.ts`. Keep both in step; a parity test exists |
| Facial grammar | `Sign.nonManual` is parsed; map `mouthPicture` and `eyebrows` to blendshapes on a character with a face |
| Different character | `SignAvatar.create({ modelUrl })`: Mixamo and Biped rigs are detected; otherwise pass a `boneMap` (see docs/AVATARS.md) |
| Calibration | constants in `planner.ts` (`DIST`, `DUR`), `body.ts` (`CONTACT_GAP`, sites), `handshapes.ts` (`THUMB`); verify with `docs/QA.md` |
