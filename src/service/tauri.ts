export type TauriInvoke = <T = unknown>(
    cmd: string,
    args?: unknown,
    options?: { headers?: Record<string, string> }
) => Promise<T>;

interface TauriGlobal {
    core?: {
        invoke?: TauriInvoke;
    };
}

export const getTauriInvoke = (): TauriInvoke | undefined => {
    const getters: Array<() => Window | null> = [() => window, () => window.top, () => window.parent];
    for (const getTarget of getters) {
        try {
            const target = getTarget() as (Window & { __TAURI__?: TauriGlobal }) | null;
            const core = target?.__TAURI__?.core;
            const invoke = core?.invoke;
            if (typeof invoke === 'function') {
                return (cmd, args, options) => invoke(cmd, args, options);
            }
        } catch {
            // Cross-origin frame access is blocked; ignore and check next candidate.
        }
    }
    return undefined;
};

export const isTauri = (): boolean => getTauriInvoke() !== undefined;

export default {
    getTauriInvoke,
    isTauri,
};
