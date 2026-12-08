import type { ReactNode } from "react";
import type { NotesPasswordDeriver } from "./todoLock";

export const useNotesPasswordKdf: (enabled: boolean) => { worker?: ReactNode; deriveKey?: NotesPasswordDeriver } = () => ({});
