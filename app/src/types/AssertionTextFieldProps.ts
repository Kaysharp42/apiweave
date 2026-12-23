export interface AssertionTextFieldProps {
  ref?: React.Ref<HTMLInputElement>;
  className?: string;
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  placeholder: string;
  ariaLabel: string;
  error: string;
  errorId: string;
}
