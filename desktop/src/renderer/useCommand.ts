import { useEffect, useRef } from "react";
import { COMMAND_EVENT, type Command } from "../shared/types";

/** Run something when the main process sends a command, such as a global shortcut. */
export function useCommand(command: Command, run: () => void) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const listener = (event: Event) => {
      if ((event as CustomEvent<Command>).detail === command) latest.current();
    };
    window.addEventListener(COMMAND_EVENT, listener);
    return () => window.removeEventListener(COMMAND_EVENT, listener);
  }, [command]);
}
