# Local Python Image Generation Server

Lightweight FastAPI + Hugging Face `diffusers` server exposing `/sdapi/v1/txt2img` and `/sdapi/v1/img2img` on port `7860` for **NorthMoon Studio**.

## Setup (Windows with 16 GB NVIDIA GPU)

```powershell
cd "e:\project\AI studio\python"
python -m venv .venv
.\.venv\Scripts\Activate.ps1

# 1. Install PyTorch with CUDA 12.8 (supports RTX 50xx sm_120 and older)
pip install torch --index-url https://download.pytorch.org/whl/cu128

# 2. Install server dependencies
pip install -r requirements.txt
```

## Run

```powershell
python server.py
```

- First run downloads `stabilityai/sdxl-turbo` (~6.5 GB) into your local Hugging Face cache; subsequent runs are **100% offline**.
- To use a different model, set `IMAGE_MODEL` before starting:
  ```powershell
  $env:IMAGE_MODEL="Lykon/dreamshaper-8"
  python server.py
  ```
- Verify it is running at `http://127.0.0.1:7860/health`.

## Connect in NorthMoon Studio

- **Provider:** `Stable Diffusion WebUI (Local)`
- **Image Endpoint URL:**
  - Leave blank (or `http://127.0.0.1:7860`) if your NestJS backend runs directly on Windows.
  - Set `http://host.docker.internal:7860` (or use the updated `docker-compose.yml`) if your backend runs in Docker.
.\.venv\Scripts\python.exe server.py