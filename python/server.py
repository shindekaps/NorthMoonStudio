"""
Lightweight local image-generation server using Hugging Face `diffusers` + FastAPI.
Exposes `/sdapi/v1/txt2img` and `/sdapi/v1/img2img` on port 7860 so it works as a
drop-in local backend for NorthMoon Studio without installing a full WebUI.
"""

import base64
import io
import os
from threading import Lock
from typing import List, Optional

import torch
from diffusers import AutoPipelineForImage2Image, AutoPipelineForText2Image
from fastapi import FastAPI, HTTPException
from PIL import Image
from pydantic import BaseModel, Field

DEFAULT_MODEL = os.getenv("IMAGE_MODEL", "stabilityai/sdxl-turbo")
HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "7860"))

app = FastAPI(title="NorthMoon Local Image Server", version="1.0.0")

_pipe_lock = Lock()
_txt2img_pipe = None
_img2img_pipe = None


def _get_device_and_dtype():
    if torch.cuda.is_available():
        return "cuda", torch.float16
    return "cpu", torch.float32


def _is_turbo_model(model_id: str) -> bool:
    return "turbo" in model_id.lower()


def _load_pipelines():
    global _txt2img_pipe, _img2img_pipe
    if _txt2img_pipe is not None and _img2img_pipe is not None:
        return _txt2img_pipe, _img2img_pipe

    device, dtype = _get_device_and_dtype()
    print(f"Loading diffusion model '{DEFAULT_MODEL}' on {device} ({dtype})...")

    kwargs = {"torch_dtype": dtype, "use_safetensors": True}
    if dtype == torch.float16 and "sdxl" in DEFAULT_MODEL.lower():
        kwargs["variant"] = "fp16"

    txt2img = AutoPipelineForText2Image.from_pretrained(DEFAULT_MODEL, **kwargs)
    txt2img = txt2img.to(device)

    # Share loaded model weights in VRAM between txt2img and img2img
    img2img = AutoPipelineForImage2Image.from_pipe(txt2img)

    _txt2img_pipe = txt2img
    _img2img_pipe = img2img
    print(f"Model '{DEFAULT_MODEL}' ready on {device}.")
    return _txt2img_pipe, _img2img_pipe


def _pil_to_base64(image: Image.Image) -> str:
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("utf-8")


def _base64_to_pil(b64_str: str) -> Image.Image:
    if "," in b64_str and b64_str.strip().startswith("data:"):
        b64_str = b64_str.split(",", 1)[1]
    raw = base64.b64decode(b64_str)
    return Image.open(io.BytesIO(raw)).convert("RGB")


def _align_dim(val: int) -> int:
    # Diffusion UNet requires dimensions divisible by 8
    clamped = max(256, min(2048, val))
    return (clamped // 8) * 8


class Txt2ImgRequest(BaseModel):
    prompt: str
    negative_prompt: str = ""
    width: int = 512
    height: int = 512
    steps: int = 20
    guidance_scale: Optional[float] = None


class Img2ImgRequest(BaseModel):
    init_images: List[str] = Field(min_length=1)
    prompt: str
    negative_prompt: str = ""
    denoising_strength: float = 0.55
    width: int = 512
    height: int = 512
    steps: int = 20
    guidance_scale: Optional[float] = None


@app.get("/health")
def health():
    device, _ = _get_device_and_dtype()
    return {
        "status": "ok",
        "model": DEFAULT_MODEL,
        "device": device,
        "loaded": _txt2img_pipe is not None,
    }


@app.post("/sdapi/v1/txt2img")
def txt2img(req: Txt2ImgRequest):
    if not req.prompt.strip():
        raise HTTPException(status_code=400, detail="Prompt is required")

    with _pipe_lock:
        pipe, _ = _load_pipelines()
        is_turbo = _is_turbo_model(DEFAULT_MODEL)
        steps = min(req.steps, 4) if is_turbo else req.steps
        guidance = req.guidance_scale if req.guidance_scale is not None else (0.0 if is_turbo else 7.5)
        width = _align_dim(req.width)
        height = _align_dim(req.height)

        kwargs = {
            "prompt": req.prompt,
            "width": width,
            "height": height,
            "num_inference_steps": max(1, steps),
            "guidance_scale": guidance,
        }
        if not is_turbo and req.negative_prompt:
            kwargs["negative_prompt"] = req.negative_prompt

        result = pipe(**kwargs)
        b64 = _pil_to_base64(result.images[0])
        return {"images": [b64]}


@app.post("/sdapi/v1/img2img")
def img2img(req: Img2ImgRequest):
    if not req.prompt.strip():
        raise HTTPException(status_code=400, detail="Prompt is required")

    try:
        init_image = _base64_to_pil(req.init_images[0])
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid init_image base64: {exc}")

    with _pipe_lock:
        _, pipe = _load_pipelines()
        is_turbo = _is_turbo_model(DEFAULT_MODEL)
        width = _align_dim(req.width)
        height = _align_dim(req.height)
        init_image = init_image.resize((width, height), Image.Resampling.LANCZOS)

        strength = max(0.1, min(1.0, req.denoising_strength))
        raw_steps = min(req.steps, 4) if is_turbo else req.steps
        # Ensure int(steps * strength) >= 1 so diffusers runs at least 1 denoising step
        steps = max(raw_steps, int(1 / strength) + 1) if is_turbo else raw_steps
        guidance = req.guidance_scale if req.guidance_scale is not None else (0.0 if is_turbo else 7.5)

        kwargs = {
            "prompt": req.prompt,
            "image": init_image,
            "strength": strength,
            "num_inference_steps": max(1, steps),
            "guidance_scale": guidance,
        }
        if not is_turbo and req.negative_prompt:
            kwargs["negative_prompt"] = req.negative_prompt

        result = pipe(**kwargs)
        b64 = _pil_to_base64(result.images[0])
        return {"images": [b64]}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=HOST, port=PORT)
