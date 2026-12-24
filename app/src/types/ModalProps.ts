export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl" | "fullscreen";
  children?: React.ReactNode;
  footer?: React.ReactNode | (() => React.ReactNode);
}
