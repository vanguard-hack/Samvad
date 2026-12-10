# Avatars

The demo has an **avatar toggle**: Robot (default), Doctor or Young doctor. The choice is remembered
in the browser. All three characters perform every sign. The engine detects the skeleton type (Mixamo or 3ds Max Biped) and
adapts automatically.

| | Robot | Doctor | Young doctor |
|---|---|---|---|
| File | `ybot.glb` (2.2 MB) | `doctor.glb` (6.0 MB) | `doctor-young.glb` (6.4 MB) |
| Source | Adobe Mixamo "Y Bot" (from Sign-Kit) | Microsoft Rocketbox `Professions/Medical_Male_03` | Microsoft Rocketbox `Professions/Medical_Male_01` |
| Look | mannequin | middle-aged: balding, moustache, white coat, stethoscope, tie | young: dark hair, white coat, white trousers |
| Licence | Adobe Mixamo terms | MIT (`apps/demo/public/models/LICENSE-Rocketbox.md`) | MIT (same) |
| Skeleton | Mixamo, T-pose | Biped, A-pose, with fingertip bones added | same as Doctor |
| Face | none | 36 blendshapes: blinking, ISL question brows (raised for yes/no, furrowed for WH), plus jaw, smile and 14 visemes kept for future mouthing | same as Doctor; hair uses an alpha-tested cut-out material |

## How the doctor was chosen

Requirements: middle-aged male doctor in a white coat; full finger rig (ISL needs every finger); a
licence that allows use in a product; works in a browser.

| Option | Verdict |
|---|---|
| **Microsoft Rocketbox** (115 rigged characters, MIT licence) | **Chosen.** `Medical_Male_03` is exactly the brief: balding, moustache, white coat, stethoscope, tie, ID badge. It has a full finger rig, and the facial version has visemes, ARKit and FACS blendshapes. |
| Ready Player Me | Not usable: the service shut down on 31 January 2026. |
| Marketplace models (CGTrader, Superhive, Unity Asset Store) | Paid, mixed licences, and finger rigs vary. |
| Procedural (built in code) | Kept as a fallback (`tools/avatar-builder/doctor.ts`). It works, but looks stylised next to Rocketbox. |

## Rebuilding `doctor.glb`

1. Get the files from the `microsoft/Microsoft-Rocketbox` repository:
   `Assets/Avatars/Professions/Medical_Male_03/Export/Medical_Male_03_facial.fbx` and its `Textures/*.tga`.
2. Convert the textures to JPEG at 1024 px, keeping the names (`m153_body_color.jpg`, …).
3. Serve that folder at `/rbx` and the repo at `/isl`, then run
   `python tools/avatar-builder/build_rocketbox.py`.

The converter (`tools/avatar-builder/rocketbox.ts`) does the following:

- converts centimetres to metres;
- adds fingertip end bones;
- splits the mesh into body, head and stethoscope, keeping a chosen set of blendshapes on the head only;
- sets PBR materials (colour and normal maps);
- exports a GLB with JPEG textures.

## Rebuilding `doctor-young.glb`

Same steps with `Medical_Male_01` (texture prefix `m152`). Its third material is an RGBA opacity map
(hair), so convert `m152_opacity_color.tga` to **PNG** to keep the alpha, not JPEG. Serve the folder at
`/rbxy`, then run:

```
ROCKETBOX_QUERY="base=/rbxy&fbx=Medical_Male_01_facial.fbx&prefix=m152&name=YoungDoctor&extra=opacity.png" \
  python tools/avatar-builder/build_rocketbox.py apps/demo/public/models/doctor-young.glb
```

## Using another character

Any humanoid with finger bones works:

```ts
SignAvatar.create({ container, modelUrl: "/models/my-character.glb" });   // Mixamo or Biped: detected
SignAvatar.create({ container, modelUrl, boneMap: myBoneMap });             // any other rig
```

Rig differences are normalised:

- Hand frames and finger axes are measured from the bind pose.
- The resting thumb direction is brought to a common reference (`THUMB_REF` in `rig.ts`), so one set of
  handshapes works on every rig.
- Elbow hinges are made perpendicular to each bone, so A-pose rigs with bent elbows work.
- The resting arm position comes from the character's own arm length.
- Characters with ARKit-named blendshapes (`EyeBlinkLeft`, `BrowInnerUp`, …) get blinking and question brows automatically.

Check a new character with:

- `tools/stress.py` with `MODEL=<name>`: runs every sign and reports errors and IK accuracy.
- `tools/lab_shots.py`: renders signs for a visual check.
