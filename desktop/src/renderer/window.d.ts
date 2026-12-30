import type { DesktopApi, NotesApi } from "../shared/types";

declare global {
  interface Window {
    desktop: DesktopApi;
    privateNotes: NotesApi;
  }
}
