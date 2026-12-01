"""
Lightweight local image-generation server using Hugging Face `diffusers` + FastAPI.
Exposes `/sdapi/v1/txt2img` and `/sdapi/v1/img2img` on port 7860 so it works as a
drop-in local backend for NorthMoon Studio without installing a full WebUI.
"""

import base64
import io
import os
import re
import time
from threading import Lock
from typing import List, Optional

from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))

MODELS_DIR = os.getenv(
    "IMAGE_MODELS_DIR",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "models"),
)
os.makedirs(MODELS_DIR, exist_ok=True)
os.environ.setdefault("HF_HOME", MODELS_DIR)
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import pymupdf
import numpy as np
import torch
from diffusers import AutoPipelineForImage2Image, AutoPipelineForText2Image, FluxPipeline
from fastapi import FastAPI, HTTPException
from PIL import Image
from pydantic import BaseModel, Field
from rapidocr_onnxruntime import RapidOCR

DEFAULT_MODEL = os.getenv("IMAGE_MODEL", "stabilityai/sdxl-turbo")
DEFAULT_WIDTH = int(os.getenv("IMAGE_DEFAULT_WIDTH", "1024"))
DEFAULT_HEIGHT = int(os.getenv("IMAGE_DEFAULT_HEIGHT", "1024"))
HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "7860"))

app = FastAPI(title="NorthMoon Local Image Server", version="1.0.0")

_pipe_lock = Lock()
_ocr_lock = Lock()
_txt2img_pipe = None
_img2img_pipe = None
_ocr_engine = None


def _get_ocr_engine() -> RapidOCR:
    global _ocr_engine
    if _ocr_engine is None:
        _ocr_engine = RapidOCR()
    return _ocr_engine


def _ocr_pil_image(image: Image.Image) -> str:
    engine = _get_ocr_engine()
    img_np = np.array(image.convert("RGB"))
    result, _ = engine(img_np)
    if not result:
        return ""
    lines = [item[1].strip() for item in result if len(item) >= 2 and item[1]]
    return "\n".join(lines)


def _get_device_and_dtype():
    if torch.cuda.is_available():
        dtype = torch.bfloat16 if _is_flux_model(DEFAULT_MODEL) else torch.float16
        return "cuda", dtype
    return "cpu", torch.float32


def _is_turbo_model(model_id: str) -> bool:
    lower = model_id.lower()
    return "turbo" in lower or "schnell" in lower


def _is_flux_model(model_id: str) -> bool:
    return "flux" in model_id.lower()


def _unload_pipelines():
    global _txt2img_pipe, _img2img_pipe
    _txt2img_pipe = None
    _img2img_pipe = None
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def _load_pipelines():
    global _txt2img_pipe, _img2img_pipe
    if _txt2img_pipe is not None and _img2img_pipe is not None:
        return _txt2img_pipe, _img2img_pipe

    device, dtype = _get_device_and_dtype()
    print(f"Loading diffusion model '{DEFAULT_MODEL}' on {device} ({dtype})...")

    if DEFAULT_MODEL.lower().endswith(".safetensors") and os.path.isfile(DEFAULT_MODEL) and _is_flux_model(DEFAULT_MODEL):
        txt2img = FluxPipeline.from_single_file(
            DEFAULT_MODEL,
            torch_dtype=dtype,
            cache_dir=MODELS_DIR,
        )
    else:
        kwargs = {"torch_dtype": dtype, "use_safetensors": True, "cache_dir": MODELS_DIR}
        if dtype == torch.float16 and "sdxl" in DEFAULT_MODEL.lower():
            kwargs["variant"] = "fp16"

        txt2img = AutoPipelineForText2Image.from_pretrained(DEFAULT_MODEL, **kwargs)
    if device == "cuda" and _is_flux_model(DEFAULT_MODEL):
        # CPU offload lets 12B FLUX.1-schnell run comfortably inside 16 GB VRAM + 32 GB RAM
        txt2img.enable_model_cpu_offload()
    else:
        txt2img = txt2img.to(device)

    # Share loaded model weights between txt2img and img2img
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
    width: int = DEFAULT_WIDTH
    height: int = DEFAULT_HEIGHT
    steps: int = 20
    guidance_scale: Optional[float] = None


class Img2ImgRequest(BaseModel):
    init_images: List[str] = Field(min_length=1)
    prompt: str
    negative_prompt: str = ""
    denoising_strength: float = 0.55
    width: int = DEFAULT_WIDTH
    height: int = DEFAULT_HEIGHT
    steps: int = 20
    guidance_scale: Optional[float] = None


class OcrImageRequest(BaseModel):
    image_base64: str


class PdfExtractRequest(BaseModel):
    pdf_base64: str
    file_name: str = "document.pdf"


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

    print(
        f"[IMG] Received txt2img request: prompt='{req.prompt[:80]}' ({req.width}x{req.height}, steps={req.steps})",
        flush=True,
    )
    t0 = time.perf_counter()
    with _pipe_lock:
        pipe, _ = _load_pipelines()
        is_turbo = _is_turbo_model(DEFAULT_MODEL)
        steps = min(req.steps, 4) if is_turbo else req.steps
        guidance = req.guidance_scale if req.guidance_scale is not None else (0.0 if is_turbo else 7.5)
        width = _align_dim(req.width)
        height = _align_dim(req.height)

        device, _ = _get_device_and_dtype()
        print(
            f"[IMG] Generating txt2img on {device} ({width}x{height}, steps={max(1, steps)})...",
            flush=True,
        )
        kwargs = {
            "prompt": req.prompt,
            "width": width,
            "height": height,
            "num_inference_steps": max(1, steps),
            "guidance_scale": guidance,
        }
        if not is_turbo and req.negative_prompt:
            kwargs["negative_prompt"] = req.negative_prompt
        if _is_flux_model(DEFAULT_MODEL):
            kwargs["max_sequence_length"] = 256

        result = pipe(**kwargs)
        b64 = _pil_to_base64(result.images[0])
        print(f"[IMG] txt2img completed in {time.perf_counter() - t0:.2f}s.", flush=True)
        return {"images": [b64]}


@app.post("/sdapi/v1/unload")
def unload():
    with _pipe_lock:
        _unload_pipelines()
    return {"status": "unloaded"}


@app.post("/sdapi/v1/img2img")
def img2img(req: Img2ImgRequest):
    if not req.prompt.strip():
        raise HTTPException(status_code=400, detail="Prompt is required")

    try:
        init_image = _base64_to_pil(req.init_images[0])
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid init_image base64: {exc}")

    print(
        f"[IMG] Received img2img request: prompt='{req.prompt[:80]}' ({req.width}x{req.height}, strength={req.denoising_strength})",
        flush=True,
    )
    t0 = time.perf_counter()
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

        device, _ = _get_device_and_dtype()
        print(
            f"[IMG] Generating img2img on {device} ({width}x{height}, steps={max(1, steps)}, strength={strength})...",
            flush=True,
        )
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
        print(f"[IMG] img2img completed in {time.perf_counter() - t0:.2f}s.", flush=True)
        return {"images": [b64]}


@app.post("/ocr/image")
def ocr_image(req: OcrImageRequest):
    if not req.image_base64.strip():
        raise HTTPException(status_code=400, detail="image_base64 is required")
    try:
        image = _base64_to_pil(req.image_base64)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image_base64: {exc}")

    with _ocr_lock:
        print(f"[OCR] Running RapidOCR on image ({image.width}x{image.height})...")
        text = _ocr_pil_image(image)
        print(f"[OCR] Extracted {len(text)} chars from image.")
    return {"text": text}


@app.post("/pdf/extract")
def extract_pdf(req: PdfExtractRequest):
    if not req.pdf_base64.strip():
        raise HTTPException(status_code=400, detail="pdf_base64 is required")

    try:
        raw_b64 = req.pdf_base64.split(",", 1)[1] if req.pdf_base64.strip().startswith("data:") else req.pdf_base64
        pdf_bytes = base64.b64decode(raw_b64)
        doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid PDF payload: {exc}")

    pages = []
    page_count = len(doc)
    print(f"[PDF] Extracting '{req.file_name}' ({page_count} pages)...")

    try:
        with _ocr_lock:
            for idx in range(page_count):
                page = doc.load_page(idx)
                raw_text = (page.get_text("text") or "").strip()
                meaningful = re.sub(r"scanned\s+(?:by|with)\s+camscanner", "", raw_text, flags=re.IGNORECASE)
                meaningful = re.sub(r"\s+", " ", meaningful).strip()

                if len(meaningful) >= 80:
                    print(f"[PDF] Page {idx + 1}/{page_count}: embedded text ({len(raw_text)} chars)")
                    pages.append({"page": idx + 1, "text": raw_text})
                else:
                    # Render scanned / image-only page at 200 DPI and run RapidOCR
                    print(f"[PDF] Page {idx + 1}/{page_count}: scanned/image-only -> running RapidOCR...")
                    pix = page.get_pixmap(matrix=pymupdf.Matrix(200 / 72, 200 / 72), alpha=False)
                    img = Image.open(io.BytesIO(pix.tobytes("png")))
                    ocr_text = _ocr_pil_image(img)
                    print(f"[PDF] Page {idx + 1}/{page_count}: RapidOCR extracted {len(ocr_text)} chars")
                    if ocr_text.strip():
                        pages.append({"page": idx + 1, "text": ocr_text})
    finally:
        doc.close()

    print(f"[PDF] Finished '{req.file_name}': {len(pages)}/{page_count} pages extracted.")
    return {"pageCount": page_count, "pages": pages}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=HOST, port=PORT)
