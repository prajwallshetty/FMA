"use client";

import { useRef, useState, type PointerEvent } from "react";
import { Eraser } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Optional hand-drawn signature. The typed name is what counts, so nobody depends on being able to draw. */
export function SignaturePad({ name }: { name: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState("");
  const drawing = useRef(false);

  const at = (event: PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return [((event.clientX - box.left) / box.width) * event.currentTarget.width, ((event.clientY - box.top) / box.height) * event.currentTarget.height] as const;
  };
  const start = (event: PointerEvent<HTMLCanvasElement>) => {
    const context = event.currentTarget.getContext("2d")!;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    context.lineWidth = 4;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = "#10102F";
    context.beginPath();
    context.moveTo(...at(event));
  };
  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const context = event.currentTarget.getContext("2d")!;
    context.lineTo(...at(event));
    context.stroke();
  };
  const end = () => {
    if (!drawing.current) return;
    drawing.current = false;
    setImage(canvas.current!.toDataURL("image/png"));
  };
  const clear = () => {
    const node = canvas.current!;
    node.getContext("2d")!.clearRect(0, 0, node.width, node.height);
    setImage("");
  };

  return (
    <div className="grid gap-1.5">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <span className="text-sm font-medium text-primary" id={`${name}-label`}>Draw your signature (optional)</span>
        {image && (
          <Button type="button" size="sm" variant="ghost" onClick={clear}>
            <Eraser className="size-3.5" aria-hidden />
            Clear
          </Button>
        )}
      </div>
      <canvas
        ref={canvas}
        width={800}
        height={260}
        role="img"
        aria-labelledby={`${name}-label`}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        className="h-32 w-full cursor-crosshair touch-none rounded-xl border border-dashed border-input bg-card sm:h-36"
      />
      <input type="hidden" name={name} value={image} />
    </div>
  );
}
