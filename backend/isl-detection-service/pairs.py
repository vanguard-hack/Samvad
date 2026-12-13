"""Second-stage OpenCV check for look-alike letter pairs (e.g. D/P, M/N, E/J, O/Q).

The landmark model picks a letter; if it is one of a confusable pair, a small classifier on HOG shape
features of a 64x64 grayscale crop of the hand decides between the two letters.
"""
import cv2
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

PAIRS = [("D", "P"), ("M", "N"), ("E", "J"), ("O", "Q")]
SIZE = 64
_hog = cv2.HOGDescriptor((SIZE, SIZE), (16, 16), (8, 8), (8, 8), 9)
HOG_DIM = 1764


def crop_hand(frame, hands, margin=0.35):
    """Square grayscale SIZExSIZE crop around all detected hand points (pixel coords of `frame`)."""
    pts = np.concatenate([np.asarray(h, np.float32)[:, :2] for h in hands])
    x0, y0 = pts.min(0); x1, y1 = pts.max(0)
    side = max(x1 - x0, y1 - y0) * (1 + 2 * margin)
    side = max(side, 32.0)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    pad = int(side)
    big = cv2.copyMakeBorder(frame, pad, pad, pad, pad, cv2.BORDER_REPLICATE)
    xa, ya = int(round(cx - side / 2)) + pad, int(round(cy - side / 2)) + pad
    c = big[ya:ya + int(side), xa:xa + int(side)]
    if c.size == 0:
        return None
    g = cv2.cvtColor(c, cv2.COLOR_BGR2GRAY)
    return cv2.resize(g, (SIZE, SIZE), interpolation=cv2.INTER_AREA)


def hog(crop):
    g = cv2.equalizeHist(crop)
    return _hog.compute(g).reshape(-1).astype(np.float32)


def augment_crop(crop, rng):
    ang = rng.normal(0, 5)
    sc = rng.uniform(0.92, 1.08)
    M = cv2.getRotationMatrix2D((SIZE / 2, SIZE / 2), ang, sc)
    M[:, 2] += rng.uniform(-3, 3, 2)
    out = cv2.warpAffine(crop, M, (SIZE, SIZE), borderMode=cv2.BORDER_REPLICATE)
    out = np.clip(out.astype(np.float32) * rng.uniform(0.85, 1.15) + rng.uniform(-12, 12), 0, 255)
    return out.astype(np.uint8)


class PairNet(nn.Module):
    def __init__(self):
        super().__init__()
        self.net = nn.Sequential(nn.Linear(HOG_DIM, 128), nn.ReLU(), nn.Dropout(0.3), nn.Linear(128, 2))

    def forward(self, x):
        return self.net(x)


def train_pair(crops, y, epochs=60, seed=0):
    """crops: (N,64,64) uint8; y: (N,) in {0,1}."""
    rng = np.random.default_rng(seed)
    torch.manual_seed(seed)
    net = PairNet()
    opt = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=1e-3)
    yt = torch.tensor(y)
    for _ in range(epochs):
        X = torch.from_numpy(np.stack([hog(augment_crop(c, rng)) for c in crops]))
        net.train()
        perm = torch.randperm(len(y))
        for s in range(0, len(y), 64):
            idx = perm[s:s + 64]
            loss = F.cross_entropy(net(X[idx]), yt[idx], label_smoothing=0.05)
            opt.zero_grad(); loss.backward(); opt.step()
    return net.eval()


@torch.no_grad()
def pair_probs(net, crop):
    return F.softmax(net(torch.from_numpy(hog(crop))[None]), 1)[0].numpy()
