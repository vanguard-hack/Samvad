# Avatar models

| File | Character | Source | Licence |
|---|---|---|---|
| `ybot.glb` | "Y Bot" robot mannequin (Mixamo rig) | Adobe Mixamo, via the Sign-Kit repository | Adobe Mixamo terms; check before commercial use |
| `doctor-young.glb` | Young male doctor: white coat, white trousers (Biped rig, 36 facial blendshapes, alpha-tested hair) | Microsoft Rocketbox `Professions/Medical_Male_01`, converted with `ROCKETBOX_QUERY="base=/rbxy&fbx=Medical_Male_01_facial.fbx&prefix=m152&name=YoungDoctor&extra=opacity.png" python tools/avatar-builder/build_rocketbox.py apps/demo/public/models/doctor-young.glb` | MIT, see `LICENSE-Rocketbox.md` |
| `doctor.glb` | Middle-aged male doctor: white coat, stethoscope, tie (Biped rig, 36 facial blendshapes) | Microsoft Rocketbox `Professions/Medical_Male_03`, converted with `tools/avatar-builder/build_rocketbox.py` | MIT, see `LICENSE-Rocketbox.md` |

All three play every sign: the engine detects the skeleton (Mixamo or Biped) automatically.
