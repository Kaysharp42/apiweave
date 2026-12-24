import { Pencil, Plus, Trash2 } from "lucide-react";

/** The glyph each kind of change to a record is listed with. */
export const PENDING_CHANGE_ICONS = {
  added: Plus,
  changed: Pencil,
  deleted: Trash2,
} as const;
