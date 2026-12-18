type TauriInvoke = <T = unknown>(
    cmd: string,
    args?: unknown,
    options?: { headers?: Record<string, string> }
) => Promise<T>;

interface TauriGlobal {
    core?: {
        invoke?: TauriInvoke;
    };
}

export const MAX_EXPORT_CHUNK_SIZE = 1024 * 1024;

const getTauriInvoke = (): TauriInvoke | undefined => {
    const getters: Array<() => Window | null> = [() => window, () => window.top, () => window.parent];
    for (const getTarget of getters) {
        try {
            const target = getTarget() as (Window & { __TAURI__?: TauriGlobal }) | null;
            const core = target?.__TAURI__?.core;
            if (typeof core?.invoke === 'function') {
                return (cmd, args, options) => core.invoke!(cmd, args, options);
            }
        } catch {
            // Cross-origin frame access is blocked; ignore and check next candidate.
        }
    }
    return undefined;
};

const isUnsupportedExportCommandError = (error: unknown): boolean => {
    const message = error instanceof Error ? error.message : String(error);
    return /command\s+begin_file_export\s+not\s+found/i.test(message);
};

const triggerBrowserDownload = (filename: string, blob: Blob) => {
    const url = window.URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();

    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
};

export const downloadBlobAs = async (filename: string, blob: Blob): Promise<void> => {
    const invoke = getTauriInvoke();
    if (!invoke) {
        triggerBrowserDownload(filename, blob);
        return;
    }

    let exportId: string | undefined;
    try {
        exportId = await invoke<string>('begin_file_export', { filename });
    } catch (error) {
        if (isUnsupportedExportCommandError(error)) {
            triggerBrowserDownload(filename, blob);
            return;
        }
        throw error;
    }

    try {
        for (let offset = 0; offset < blob.size; offset += MAX_EXPORT_CHUNK_SIZE) {
            const chunk = new Uint8Array(await blob.slice(offset, offset + MAX_EXPORT_CHUNK_SIZE).arrayBuffer());
            await invoke('append_file_export', chunk, {
                headers: { 'x-rmt-export-id': exportId },
            });
        }
        const finishId = exportId;
        exportId = undefined;
        await invoke('finish_file_export', { exportId: finishId });
    } catch (error) {
        if (exportId !== undefined) {
            await invoke('abort_file_export', { exportId }).catch(() => undefined);
        }
        throw error;
    }
};

export const downloadAs = (filename: string, type: string, data: BlobPart): Promise<void> => {
    const blob = new Blob([data], { type });
    return downloadBlobAs(filename, blob);
};

export default {
    downloadAs,
    downloadBlobAs,
};
