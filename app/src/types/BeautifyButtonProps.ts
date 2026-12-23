import type { IconButtonProps } from "./IconButtonProps";

export interface BeautifyButtonProps {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  /**
   * The control's square size. Defaults to `sm` (30px), which is what the
   * modal's JSON body header and the workflow JSON editor footer wear; a node
   * passes `xs` to match the other in-node controls.
   */
  size?: IconButtonProps["size"];
}
