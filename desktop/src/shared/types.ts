export type Bounds = { x: number; y: number; width: number; height: number };

export const ACTIONS = {
  toggle: "Show or hide the overlay",
  answer: "Suggest an answer now",
  listen: "Start or stop listening",
  opacityUp: "More solid",
  opacityDown: "More see-through",
  nextMonitor: "Move to the next monitor",
  privacy: "Turn Privacy Mode on or off",
} as const;
export type Action = keyof typeof ACTIONS;

export type Settings = {
  serverUrl: string;
  opacity: number;
  bounds: Bounds | null;
  /** The user ticked "Don't ask again" when allowing system audio. */
  audioAllowed: boolean;
  /** Hides the private notes window, and only that window, from screen capture. */
  privacyMode: boolean;
  shortcuts: Record<Action, string>;
};
export type SettingsPatch = Partial<Omit<Settings, "bounds">>;

export type DesktopState = {
  settings: Settings;
  /** Shortcuts that Windows or another app already uses. */
  unavailable: Action[];
};

export type WindowAction = "minimize" | "hide" | "close" | "notes" | "nextMonitor";

/** What the overlay window may ask of the main process. */
export type DesktopApi = {
  state(): Promise<DesktopState>;
  /** Rejects with a readable message when a value is not allowed. */
  update(patch: SettingsPatch): Promise<DesktopState>;
  window(action: WindowAction): void;
  setListening(listening: boolean): void;
  onState(listener: (state: DesktopState) => void): () => void;
};

export type PrivateNote = { id: string; title: string; body: string };

/** What the private notes window may ask of the main process. It has no way to reach the AI. */
export type NotesApi = {
  load(): Promise<{ notes: PrivateNote[]; privacyMode: boolean }>;
  save(notes: PrivateNote[]): Promise<void>;
  setPrivacyMode(on: boolean): void;
  onPrivacyMode(listener: (on: boolean) => void): () => void;
};

/** Fired on the overlay's window by the main process. */
export const COMMAND_EVENT = "interviewpilot:command";
export type Command = "answer" | "listen" | "signed-out";
