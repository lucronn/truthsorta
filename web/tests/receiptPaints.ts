type ReceiptPaint = {text: string; x: number; y: number; width: number; size: number; canvasWidth: number; canvasHeight: number};
export type RecordedWindow = typeof window & {receiptPaints: ReceiptPaint[]};

export function captureReceiptPaints() {
  Object.defineProperty(navigator, 'canShare', {configurable: true, value: () => false});
  const paints: ReceiptPaint[] = [];
  (window as RecordedWindow).receiptPaints = paints;
  const draw = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function(text, x, y, maxWidth) {
    paints.push({text, x, y, width: this.measureText(text).width, size: Number(this.font.match(/(\d+)px/)?.[1]),
      canvasWidth: this.canvas.width, canvasHeight: this.canvas.height});
    draw.call(this, text, x, y, maxWidth);
  };
}
