/** What a step, or a frame as one block, covers on its level of the canvas. */
export interface StepBox {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
