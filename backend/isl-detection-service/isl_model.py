"""Standalone (OpenHands-free) loader + preprocessing for the OpenHands INCLUDE BiLSTM checkpoint.

Everything here mirrors OpenHands' own code:
  - pose layout       : 75 points = 33 body + 21 left hand + 21 right hand (face dropped), x/y only
  - PoseSelect        : preset mediapipe_holistic_minimal_27
  - CenterAndScaleNorm: clip-level, reference points = shoulders (indices 3,4 of the 27)
  - model             : flatten -> 4-layer BiLSTM(128) -> attention -> Linear(263)
"""
import csv
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

SELECT_27 = [0, 2, 5, 11, 12, 13, 14, 33, 37, 38, 41, 42, 45, 46, 49, 50, 53, 54,
             58, 59, 62, 63, 66, 67, 70, 71, 74]
SHOULDERS = (3, 4)   # positions inside the 27-point selection


def frame_to_75(results):
    """MediaPipe Holistic results -> (75,3) array. Missing parts are zeros (as in training)."""
    def arr(lm, n):
        return np.array([[p.x, p.y, p.z] for p in lm.landmark]) if lm else np.zeros((n, 3))
    return np.concatenate([arr(results.pose_landmarks, 33),
                           arr(results.left_hand_landmarks, 21),
                           arr(results.right_hand_landmarks, 21)]).astype(np.float32)


def preprocess(clip75):
    """clip75: (T,75,3) raw MediaPipe coords -> (1,T,54) float32 tensor for the model."""
    x = np.asarray(clip75, dtype=np.float32)[:, SELECT_27, :2]            # (T,27,2)  select + drop z
    p1, p2 = x[:, SHOULDERS[0]], x[:, SHOULDERS[1]]                        # (T,2)
    center = ((p1 + p2) / 2).mean(axis=0)                                  # clip-level
    mean_dist = np.sqrt(((p1 - p2) ** 2).sum(-1)).mean()
    scale = 1.0 / mean_dist if mean_dist > 0 else 1.0                      # OpenHands: no-op if inf
    if not np.isfinite(scale):
        center, scale = 0.0, 1.0
    x = (x - center) * scale
    x = x.transpose(2, 0, 1)                                               # (C,T,V)
    x = x.transpose(1, 0, 2).reshape(x.shape[1], -1)                       # (T, C*V) channel-major
    return torch.from_numpy(np.ascontiguousarray(x))[None]


class AttentionBlock(nn.Module):
    def __init__(self, hidden):
        super().__init__()
        self.fc1 = nn.Linear(hidden, hidden, bias=False)
        self.fc2 = nn.Linear(hidden * 2, hidden, bias=False)

    def forward(self, h):
        score = torch.bmm(self.fc1(h), h[:, -1, :].unsqueeze(2)).squeeze(2)
        w = F.softmax(score, dim=1)
        ctx = torch.bmm(h.permute(0, 2, 1), w.unsqueeze(2)).squeeze(2)
        return torch.tanh(self.fc2(torch.cat((ctx, h[:, -1, :]), dim=1)))


class Decoder(nn.Module):
    def __init__(self, n_in=54, hidden=128, layers=4, n_class=263):
        super().__init__()
        self.rnn = nn.LSTM(n_in, hidden, layers, bidirectional=True)   # NOTE: batch_first=False, as in OpenHands
        self.attn_block = AttentionBlock(hidden * 2)
        self.fc = nn.Linear(hidden * 2, n_class)

    def forward(self, x):
        out, _ = self.rnn(x)
        return self.fc(self.attn_block(out))


class ISLNet(nn.Module):
    def __init__(self, n_class=263):
        super().__init__()
        self.decoder = Decoder(n_class=n_class)

    def forward(self, x):          # x: (B,T,54)
        return self.decoder(x)


def load_classes(train_csv):
    """Same rule as OpenHands INCLUDEDataset.read_glosses: sorted unique 'Word' values of train_include.csv."""
    with open(train_csv, newline="") as f:
        return sorted({row["Word"] for row in csv.DictReader(f)})


def load_model(weights_path, n_class=263):
    net = ISLNet(n_class)
    sd = torch.load(weights_path, map_location="cpu", weights_only=True)
    sd = {k[len("model."):]: v for k, v in sd.items() if k.startswith("model.")}
    net.load_state_dict(sd, strict=True)
    return net.eval()


@torch.no_grad()
def predict(net, clip75, classes, topk=3):
    probs = F.softmax(net(preprocess(clip75)), dim=1)[0]
    p, i = probs.topk(topk)
    return [(classes[j], float(q)) for q, j in zip(p, i)]


# ---------------------------------------------------------------------------
# Graph models (ST-GCN / SL-GCN): batch-independent, unlike the BiLSTM above.
# ---------------------------------------------------------------------------
def preprocess_gcn(clip75):
    """(T,75,3) -> (1,2,T,27) tensor: same preprocessing as the LSTM, arranged as (N,C,T,V)."""
    x = preprocess(clip75)                              # (1,T,54), channel-major (x*27 then y*27)
    return x.view(1, x.shape[1], 2, 27).permute(0, 2, 1, 3).contiguous()


class GCNNet(nn.Module):
    def __init__(self, encoder, decoder):
        super().__init__()
        self.encoder, self.decoder = encoder, decoder

    def forward(self, x):                               # x: (N,2,T,27)
        return self.decoder(self.encoder(x))


def load_gcn(kind, n_class=263, weights=None):
    """kind: 'stgcn' or 'slgcn'. weights: optional path to fine-tuned weights."""
    from omegaconf import OmegaConf
    from ohgcn.fc import FC
    cfg = OmegaConf.load(f"data/{kind}_config.yaml")
    if kind == "stgcn":
        from ohgcn.st_gcn import STGCN
        enc = STGCN(in_channels=2, **cfg.model.encoder.params)
    elif kind == "slgcn":
        from ohgcn.decoupled_gcn import DecoupledGCN
        enc = DecoupledGCN(in_channels=2, **cfg.model.encoder.params)
    else:
        raise ValueError(kind)
    dec = FC(n_features=enc.n_out_features, num_class=n_class, **cfg.model.decoder.params)
    net = GCNNet(enc, dec)
    sd = torch.load(weights or f"data/include_{kind}_weights.pt", map_location="cpu", weights_only=True)
    sd = {k[len("model."):]: v for k, v in sd.items() if k.startswith("model.")}
    net.load_state_dict(sd, strict=True)
    return net.eval()


def load_any(kind, weights=None):
    """kind: 'lstm' | 'stgcn' | 'slgcn' -> (net, preprocess_fn)."""
    if kind == "lstm":
        return load_model("data/include_lstm_weights.pt"), preprocess
    return load_gcn(kind, weights=weights), preprocess_gcn


@torch.no_grad()
def predict_with(net, prep, clip75, classes, topk=3):
    probs = F.softmax(net(prep(clip75)), dim=1)[0]
    p, i = probs.topk(topk)
    return [(classes[j], float(q)) for q, j in zip(p, i)]
