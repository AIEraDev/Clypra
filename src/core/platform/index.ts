import { PlatformInterface, getPlatformType } from "./platform";
import { TauriPlatformAdapter } from "./adapters/tauriAdapter";

let activePlatform: PlatformInterface;

const platformType = getPlatformType();

if (platformType === "tauri") activePlatform = new TauriPlatformAdapter();

export { activePlatform as platform };
export * from "./platform";
