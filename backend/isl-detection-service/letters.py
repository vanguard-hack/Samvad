"""Fingerspelling (ISL letters/digits) from MediaPipe hand points: features, augmentation, small MLP.

Coordinates are PIXEL coordinates (x*width, y*height) of the 21 hand landmarks, so image shape does not matter.
Up to two hands are used (many ISL letters are two-handed); hands are ordered left-to-right in the image.
"""
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

N_FEAT = 84   # 2 hands x (20 points x 2 + present flag) + relative position of hand 2 vs hand 1


def features(hands):
    """hands: list of (21,2) arrays (pixel coords) -> (84,) float32."""
    hs = sorted([np.asarray(h, np.float32)[:, :2] for h in hands], key=lambda h: h[0, 0])[:2]
    f = np.zeros(N_FEAT, np.float32)
    ref = None
    for i, h in enumerate(hs):
        scale = float(np.linalg.norm(h[9] - h[0]))
        scale = scale if scale > 1e-4 else 1.0
        f[i * 41:i * 41 + 40] = ((h[1:] - h[0]) / scale).reshape(-1)
        f[i * 41 + 40] = 1.0
        if i == 0:
            ref = (h[0], scale)
    if len(hs) == 2:
        f[82:84] = (hs[1][0] - ref[0]) / ref[1]
    return f


def augment(hands, rng):
    """Rotation (about +-20 deg), anisotropic scale/shear (fakes hand tilt), jitter, left/right flip."""
    ang = rng.normal(0, 0.35)
    c, s = np.cos(ang), np.sin(ang)
    R = np.array([[c, -s], [s, c]], np.float32)
    A = np.array([[rng.uniform(0.8, 1.2), rng.normal(0, 0.12)],
                  [rng.normal(0, 0.12), rng.uniform(0.8, 1.2)]], np.float32)
    flip = rng.random() < 0.5
    ctr = np.concatenate(hands).mean(0)
    out = []
    for h in hands:
        p = ((h - ctr) @ A.T) @ R.T
        if flip:
            p[:, 0] *= -1
        hs = float(np.linalg.norm(h[9] - h[0]))
        p = p + rng.normal(0, 0.03 * max(hs, 1.0), p.shape)
        out.append((p + ctr).astype(np.float32))
    return out


class LetterNet(nn.Module):
    def __init__(self, n_class):
        super().__init__()
        self.net = nn.Sequential(nn.Linear(N_FEAT, 256), nn.ReLU(), nn.Dropout(0.2),
                                 nn.Linear(256, 128), nn.ReLU(), nn.Linear(128, n_class))

    def forward(self, x):
        return self.net(x)


def unpack(raw, n_hands, i):
    return [raw[i, j] for j in range(int(n_hands[i]))]


def train_letters(raw, n_hands, y, n_class, epochs=40, seed=0, log=print):
    """raw: (N,2,21,2) pixel coords, n_hands: (N,), y: (N,) ints. Returns trained net."""
    rng = np.random.default_rng(seed)
    torch.manual_seed(seed)
    net = LetterNet(n_class)
    opt = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs)
    yt = torch.tensor(y)
    for ep in range(epochs):
        X = torch.from_numpy(np.stack([features(augment(unpack(raw, n_hands, i), rng)) for i in range(len(y))]))
        net.train()
        perm = torch.randperm(len(y))
        tot = 0.0
        for s in range(0, len(y), 128):
            idx = perm[s:s + 128]
            loss = F.cross_entropy(net(X[idx]), yt[idx], label_smoothing=0.05)
            opt.zero_grad(); loss.backward(); opt.step()
            tot += float(loss.detach()) * len(idx)
        sched.step()
        if (ep + 1) % 10 == 0 or ep == 0:
            log(f"  epoch {ep + 1:3d}  loss {tot / len(y):.3f}")
    return net.eval()


@torch.no_grad()
def accuracy(net, raw, n_hands, y):
    X = torch.from_numpy(np.stack([features(unpack(raw, n_hands, i)) for i in range(len(y))]))
    pred = net(X).argmax(1).numpy()
    return float((pred == np.asarray(y)).mean()), pred
