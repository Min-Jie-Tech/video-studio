"""把 Mac 用的聽寫模型轉成雲端（一般處理器）用的格式：同一個模型、縮成 8 位元（約 0.8 GB）。維護者換模型時才要跑。

uv run --with ctranslate2 --with 'tokenizers<1' python tools/make_speech_model.py <輸出資料夾>
輸出 CTranslate2／faster-whisper 的格式，連同 models.json 裡要填的指紋一起印出來。
"""

import base64
import hashlib
import json
import sys
from pathlib import Path

import ctranslate2
import mlx.core as mx
import mlx_whisper
import numpy as np
from ctranslate2.specs import whisper_spec
from huggingface_hub import snapshot_download
from mlx_whisper.tokenizer import get_tokenizer

NAME = "mlx-community/whisper-large-v3-turbo"


def weights_into(spec, w, cfg):
    arr = lambda k: np.array(w[k].astype(mx.float32))

    def norm(layer, k):
        layer.gamma, layer.beta = arr(f"{k}.weight"), arr(f"{k}.bias")

    def join(parts, k):
        """查詢、索引、內容三塊接在一起（索引沒有偏移量，補零）"""
        a = [arr(f"{k}.{p}.weight") for p in parts]
        b = [arr(f"{k}.{p}.bias") if f"{k}.{p}.bias" in w else np.zeros(x.shape[0], np.float32) for p, x in zip(parts, a)]
        return np.concatenate(a), np.concatenate(b)

    def attention(layer, k, cross):
        rows = [("query",), ("key", "value")] if cross else [("query", "key", "value")]
        for n, parts in enumerate(rows):
            layer.linear[n].weight, layer.linear[n].bias = join(parts, k)
        layer.linear[-1].weight, layer.linear[-1].bias = arr(f"{k}.out.weight"), arr(f"{k}.out.bias")

    def block(layer, k, cross):
        attention(layer.self_attention, f"{k}.attn", False)
        norm(layer.self_attention.layer_norm, f"{k}.attn_ln")
        if cross:
            attention(layer.attention, f"{k}.cross_attn", True)
            norm(layer.attention.layer_norm, f"{k}.cross_attn_ln")
        layer.ffn.linear_0.weight, layer.ffn.linear_0.bias = arr(f"{k}.mlp1.weight"), arr(f"{k}.mlp1.bias")
        layer.ffn.linear_1.weight, layer.ffn.linear_1.bias = arr(f"{k}.mlp2.weight"), arr(f"{k}.mlp2.bias")
        norm(layer.ffn.layer_norm, f"{k}.mlp_ln")

    for n in ("conv1", "conv2"):
        c = getattr(spec.encoder, n)
        c.weight, c.bias = arr(f"encoder.{n}.weight").transpose(0, 2, 1), arr(f"encoder.{n}.bias")
    # 時間位置：固定公式，模型檔裡沒有存
    half = cfg["n_audio_state"] // 2
    t = np.arange(cfg["n_audio_ctx"])[:, None] * np.exp(-np.log(10000) / (half - 1) * np.arange(half))[None]
    spec.encoder.position_encodings.encodings = np.concatenate([np.sin(t), np.cos(t)], axis=1).astype(np.float32)
    for i, layer in enumerate(spec.encoder.layer):
        block(layer, f"encoder.blocks.{i}", False)
    norm(spec.encoder.layer_norm, "encoder.ln_post")
    spec.decoder.embeddings.weight = arr("decoder.token_embedding.weight")
    spec.decoder.position_encodings.encodings = arr("decoder.positional_embedding")
    for i, layer in enumerate(spec.decoder.layer):
        block(layer, f"decoder.blocks.{i}", True)
    norm(spec.decoder.layer_norm, "decoder.ln")
    spec.decoder.projection.weight = spec.decoder.embeddings.weight


def tokenizer_json(tok, out: Path) -> list[str]:
    """OpenAI 的字表（tiktoken）→ tokenizers 格式；回傳照編號排的全部字"""
    from tokenizers import AddedToken, Tokenizer
    from tokenizers.decoders import ByteLevel as Join
    from tokenizers.models import BPE
    from tokenizers.pre_tokenizers import ByteLevel

    ranks = {}
    for line in (Path(mlx_whisper.__file__).parent / "assets" / "multilingual.tiktoken").read_text().splitlines():
        if line:
            raw, n = line.split()
            ranks[base64.b64decode(raw)] = int(n)
    # GPT-2 的位元組寫法：看得到的字照寫，其他的移到 256 以後
    seen = [*range(33, 127), *range(161, 173), *range(174, 256)]
    table = {b: chr(b) for b in seen} | {b: chr(256 + n) for n, b in enumerate(b for b in range(256) if b not in seen)}
    show = lambda bs: "".join(table[b] for b in bs)

    def split(word: bytes):
        """這個字是由哪兩塊合起來的：照順序合併，合到剩兩塊"""
        parts = [bytes([b]) for b in word]
        while len(parts) > 2:
            n = min((ranks.get(parts[i] + parts[i + 1], 1 << 30), i) for i in range(len(parts) - 1))[1]
            parts[n : n + 2] = [parts[n] + parts[n + 1]]
        return parts

    ordered = sorted(ranks, key=ranks.get)
    vocab = {show(b): ranks[b] for b in ordered}
    merges = [tuple(show(p) for p in split(b)) for b in ordered if len(b) > 1]
    t = Tokenizer(BPE(vocab=vocab, merges=merges))
    t.pre_tokenizer = ByteLevel(add_prefix_space=False)
    t.decoder = Join()
    special = sorted(tok.special_tokens.items(), key=lambda x: x[1])
    t.add_special_tokens([AddedToken(s, special=True, normalized=False) for s, n in special if n < tok.timestamp_begin])
    t.add_tokens([AddedToken(s, special=False, normalized=False) for s, n in special if n >= tok.timestamp_begin])
    for s, n in special:
        assert t.token_to_id(s) == n, (s, n, t.token_to_id(s))
    t.save(str(out))
    return [show(b) for b in ordered] + [s for s, _ in special]


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    src = Path(snapshot_download(NAME, local_files_only=True))
    cfg, w = json.loads((src / "config.json").read_text()), mx.load(str(src / "weights.safetensors"))
    tok = get_tokenizer(True, num_languages=cfg["n_vocab"] - 51765 - 1, language="zh", task="transcribe")
    words = tokenizer_json(tok, out / "tokenizer.json")
    assert len(words) == cfg["n_vocab"], (len(words), cfg["n_vocab"])

    spec = whisper_spec.WhisperSpec(cfg["n_audio_layer"], cfg["n_audio_head"], cfg["n_text_layer"], cfg["n_text_head"])
    weights_into(spec, w, cfg)
    spec.register_vocabulary(words)
    first = tok.sot + 1
    spec.config.alignment_heads = [list(map(int, x)) for x in w["alignment_heads"].tolist()]
    spec.config.lang_ids = list(range(first, first + tok.num_languages))
    spec.config.suppress_ids = list(tok.non_speech_tokens)
    spec.config.suppress_ids_begin = [tok.encode(" ")[0], tok.eot]
    spec.validate()
    spec.optimize(quantization="int8")
    spec.save(str(out))
    (out / "preprocessor_config.json").write_text(json.dumps({"feature_size": cfg["n_mels"], "sampling_rate": 16000, "hop_length": 160, "chunk_length": 30, "n_fft": 400}))
    for f in sorted(out.iterdir()):
        print(json.dumps({"name": f.name, "sha256": hashlib.sha256(f.read_bytes()).hexdigest(), "size": f.stat().st_size}))


if __name__ == "__main__":
    main()
