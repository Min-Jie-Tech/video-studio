#!/bin/bash
# 盲測不滿意時用：刪掉 Qwen3-TTS 的兩個模型和這個資料夾的 Python 環境（不會動 media-ai、Whisper 模型、Gemini 設定）。
# 用法：bash voice-local/cleanup.sh
set -e
cd "$(dirname "$0")"
.venv/bin/hf cache rm -y model/mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit model/mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit
.venv/bin/hf cache prune -y || true
rm -rf .venv
echo "已刪除 Qwen3-TTS 模型與 voice-local/.venv。試聽檔留在 voice-local/blind/，整個 voice-local/ 也可以直接刪。"
