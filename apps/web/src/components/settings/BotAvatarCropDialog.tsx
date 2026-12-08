import { MAX_BOT_AVATAR_LENGTH } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { useState } from "react";
import Cropper, { type Area, type Point } from "react-easy-crop";
import "react-easy-crop/react-easy-crop.css";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

export const MAX_BOT_AVATAR_FILE_BYTES = 5 * 1024 * 1024;
const BOT_AVATAR_OUTPUT_SIZE = 256;
export const BOT_AVATAR_ACCEPT = "image/png,image/jpeg,image/webp,image/gif";

const ACCEPTED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const ACCEPTED_EXTENSION_RE = /\.(png|jpe?g|webp|gif)$/i;
const WEBP_EXPORT_QUALITIES = [0.9, 0.8, 0.65] as const;

export type BotAvatarFileError = "invalid-type" | "file-too-large";

export function validateBotAvatarFile(file: File): BotAvatarFileError | null {
  const mime = file.type.toLowerCase();
  const validType = mime ? ACCEPTED_MIME_TYPES.has(mime) : ACCEPTED_EXTENSION_RE.test(file.name);
  if (!validType) {
    return "invalid-type";
  }
  if (file.size > MAX_BOT_AVATAR_FILE_BYTES) {
    return "file-too-large";
  }
  return null;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load image"));
    img.src = src;
  });
}

async function cropImageToWebpDataUrl(
  imageSrc: string,
  pixelCrop: Area,
  outputSize = BOT_AVATAR_OUTPUT_SIZE,
): Promise<string> {
  const image = await loadImage(imageSrc);
  const canvas = document.createElement("canvas");
  canvas.width = outputSize;
  canvas.height = outputSize;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable");
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  const sx = Math.max(0, Math.round(pixelCrop.x));
  const sy = Math.max(0, Math.round(pixelCrop.y));
  const sw = Math.max(1, Math.min(image.naturalWidth - sx, Math.round(pixelCrop.width)));
  const sh = Math.max(1, Math.min(image.naturalHeight - sy, Math.round(pixelCrop.height)));

  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, outputSize, outputSize);

  for (const quality of WEBP_EXPORT_QUALITIES) {
    const dataUrl = canvas.toDataURL("image/webp", quality);
    if (dataUrl.length <= MAX_BOT_AVATAR_LENGTH) {
      return dataUrl;
    }
  }

  throw new Error("Cropped image exceeds maximum allowed size");
}

function BotAvatarCropDialogContent({
  imageSrc,
  processing,
  onProcessingChange,
  onCancel,
  onConfirm,
}: {
  readonly imageSrc: string;
  readonly processing: boolean;
  readonly onProcessingChange: (processing: boolean) => void;
  readonly onCancel: () => void;
  readonly onConfirm: (croppedDataUrl: string) => void;
}) {
  const gt = useGT();
  const [crop, setCrop] = useState<Point>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);
  const [error, setError] = useState("");

  const handleConfirm = async () => {
    if (!croppedAreaPixels || processing) return;
    onProcessingChange(true);
    setError("");
    try {
      const dataUrl = await cropImageToWebpDataUrl(imageSrc, croppedAreaPixels);
      onConfirm(dataUrl);
    } catch {
      setError(gt("裁剪头像失败，请换一张图片重试。"));
      onProcessingChange(false);
    }
  };

  return (
    <>
      <DialogHeader className="shrink-0">
        <DialogTitle>
          <T>裁剪头像</T>
        </DialogTitle>
        <DialogDescription>
          <T>拖动调整位置，使用滑块缩放裁剪区域。</T>
        </DialogDescription>
      </DialogHeader>

      <DialogPanel>
        <div className="space-y-4">
          <div className="relative h-72 w-full overflow-hidden rounded-xl bg-black/85">
            <Cropper
              disableAutomaticStylesInjection
              image={imageSrc}
              crop={crop}
              zoom={zoom}
              aspect={1}
              minZoom={1}
              maxZoom={4}
              cropShape="rect"
              showGrid={false}
              classes={{ cropAreaClassName: "rounded-2xl" }}
              onCropChange={setCrop}
              onZoomChange={setZoom}
              onCropComplete={(_, pixels) => setCroppedAreaPixels(pixels)}
            />
          </div>

          <div className="flex items-center gap-3 px-1">
            <ZoomOutIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <input
              type="range"
              min={1}
              max={4}
              step={0.05}
              value={zoom}
              aria-label={gt("缩放比例")}
              onChange={(e) => setZoom(Number(e.target.value))}
              className="h-1.5 flex-1 cursor-pointer accent-primary"
            />
            <ZoomInIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </div>

          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>
      </DialogPanel>

      <DialogFooter>
        <Button variant="outline" disabled={processing} onClick={onCancel}>
          <T>取消</T>
        </Button>
        <Button disabled={processing || !croppedAreaPixels} onClick={() => void handleConfirm()}>
          {processing ? <T>处理中…</T> : <T>确定</T>}
        </Button>
      </DialogFooter>
    </>
  );
}

export function BotAvatarCropDialog({
  imageSrc,
  onCancel,
  onConfirm,
}: {
  readonly imageSrc: string | null;
  readonly onCancel: () => void;
  readonly onConfirm: (croppedDataUrl: string) => void;
}) {
  const [processing, setProcessing] = useState(false);

  return (
    <Dialog
      open={imageSrc !== null}
      onOpenChange={(open) => {
        if (!open && !processing) {
          onCancel();
        }
      }}
    >
      <DialogPopup className="max-w-md overflow-hidden">
        {imageSrc ? (
          <BotAvatarCropDialogContent
            key={imageSrc}
            imageSrc={imageSrc}
            processing={processing}
            onProcessingChange={setProcessing}
            onCancel={onCancel}
            onConfirm={(croppedDataUrl) => {
              setProcessing(false);
              onConfirm(croppedDataUrl);
            }}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
